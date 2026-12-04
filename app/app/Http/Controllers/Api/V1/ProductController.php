<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\ResolvesSelloutClient;
use App\Http\Controllers\Controller;
use App\Models\Product;
use App\Support\Access\AccessService;
use App\Support\Media\ImageStore;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\URL;
use RuntimeException;
use ZipArchive;

/**
 * Catálogo maestro de productos de un cliente (propios y de la competencia): nombre, marca, SKU, equivalencias con cada cadena,
 * color e imagen. Lo consumen Sell-out, los levantamientos en terreno y los módulos que vengan.
 * Permisos: productos.{ver,crear,editar,eliminar} con alcance por organización.
 */
class ProductController extends Controller
{
    use ResolvesSelloutClient;

    public function __construct(private AccessService $access) {}

    public function index(Request $request): JsonResponse
    {
        $org = $this->client($request, 'productos.ver');
        $request->validate(['kind' => ['nullable', 'in:'.implode(',', Product::KINDS)], 'active' => ['nullable', 'boolean'], 'q' => ['nullable', 'string', 'max:100']]);
        $rows = Product::where('organization_id', $org)
            ->when($request->filled('kind'), fn ($q) => $q->where('kind', $request->query('kind')))
            ->when($request->filled('active'), fn ($q) => $q->where('active', $request->boolean('active')))
            ->when($request->filled('q'), fn ($q) => $q->where(fn ($w) => $w->where('name', 'ilike', '%'.$request->query('q').'%')->orWhere('brand', 'ilike', '%'.$request->query('q').'%')->orWhere('sku', 'ilike', '%'.$request->query('q').'%')))
            ->orderBy('sort')->orderBy('name')->get();

        return response()->json($rows->map(fn ($p) => self::present($p)));
    }

    public function store(Request $request): JsonResponse
    {
        $org = $this->client($request, 'productos.crear');
        $data = $this->validated($request, $org);
        $p = Product::create($data + ['tenant_id' => $request->user()->tenant_id, 'organization_id' => $org]);

        return response()->json(self::present($p->refresh()), 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $p = $this->find($request, $id, 'editar');
        $p->update($this->validated($request, $p->organization_id, $p->id, true));

        return response()->json(self::present($p->refresh()));
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $p = $this->find($request, $id, 'eliminar');
        abort_if(DB::table('sellout.sales')->where('product_id', $p->id)->exists(), 409, 'El producto tiene ventas cargadas: desactívelo en vez de eliminarlo.');
        abort_if(DB::table('fieldaudit.answers')->whereRaw('value::text like ?', ['%'.$p->id.'%'])->exists(), 409, 'El producto figura en levantamientos ya respondidos: desactívelo en vez de eliminarlo.');
        $p->image_path && Storage::disk('local')->delete($p->image_path);
        $p->delete();

        return response()->json(null, 204);
    }

    /** Imagen del producto (PNG/WebP con transparencia recomendado). */
    public function image(Request $request, string $id): JsonResponse
    {
        $p = $this->find($request, $id, 'editar');
        $request->validate(['file' => ['required', 'file', 'max:8192']]);
        try {
            $img = ImageStore::store($request->file('file'), "products/{$p->tenant_id}", 700, true);
        } catch (RuntimeException $e) {
            abort(422, $e->getMessage());
        }
        $p->image_path && Storage::disk('local')->delete($p->image_path);
        $p->update(['image_path' => $img['path'], 'image_mime' => $img['mime']]);

        return response()->json(self::present($p->refresh()));
    }

    /**
     * Carga masiva de imágenes: archivos sueltos (files[]) o un .zip (file). El nombre del archivo, sin extensión, debe ser el SKU del producto
     * (301208.png → SKU 301208). Informa qué archivos se asociaron y cuáles no (sin producto, SKU repetido, imagen inválida).
     */
    public function images(Request $request): JsonResponse
    {
        $org = $this->client($request, 'productos.editar');
        $request->validate(['file' => ['nullable', 'file', 'max:51200'], 'files' => ['nullable', 'array', 'max:300'], 'files.*' => ['file', 'max:8192']]);
        abort_unless($request->hasFile('file') || $request->hasFile('files'), 422, 'Suba un archivo .zip o las imágenes.');

        $tmp = [];
        $items = [];
        foreach ((array) $request->file('files', []) as $f) {
            $items[] = [$f->getClientOriginalName(), $f];
        }
        if ($zip = $request->file('file')) {
            $items = array_merge($items, $this->unzip($zip, $tmp));
        }

        $bySku = Product::where('organization_id', $org)->whereNotNull('sku')->get()->groupBy(fn ($p) => mb_strtolower(trim($p->sku)));
        $report = [];
        $done = [];
        foreach ($items as [$name, $file]) {
            if ($file === null) {
                $report[] = ['file' => $name, 'status' => 'error', 'message' => 'La imagen supera 8 MB.'];

                continue;
            }
            $stem = mb_strtolower(pathinfo($name, PATHINFO_FILENAME));
            $matches = $bySku->get($stem);
            if (! $matches) {
                $report[] = ['file' => $name, 'status' => 'sin_producto', 'message' => 'Ningún producto tiene ese SKU.'];
            } elseif ($matches->count() > 1) {
                $report[] = ['file' => $name, 'status' => 'ambiguo', 'message' => 'Hay '.$matches->count().' productos con ese SKU: '.$matches->pluck('name')->implode(' / ')];
            } elseif (isset($done[$matches[0]->id])) {
                $report[] = ['file' => $name, 'status' => 'repetido', 'message' => 'Ya se usó otra imagen para este producto ('.$done[$matches[0]->id].').'];
            } else {
                $p = $matches[0];
                try {
                    $img = ImageStore::store($file, "products/{$p->tenant_id}", 700, true);
                } catch (RuntimeException $e) {
                    $report[] = ['file' => $name, 'status' => 'error', 'message' => $e->getMessage()];

                    continue;
                }
                $p->image_path && Storage::disk('local')->delete($p->image_path);
                $p->update(['image_path' => $img['path'], 'image_mime' => $img['mime']]);
                $done[$p->id] = $name;
                $report[] = ['file' => $name, 'status' => 'ok', 'product' => $p->name];
            }
        }
        foreach ($tmp as $t) {
            @unlink($t);
        }

        return response()->json(['updated' => count($done), 'total' => count($report), 'items' => $report]);
    }

    /** @return list<array{0:string,1:?UploadedFile}> */
    private function unzip(UploadedFile $zipFile, array &$tmp): array
    {
        $zip = new ZipArchive;
        abort_unless($zip->open($zipFile->getRealPath()) === true, 422, 'El .zip no se pudo leer.');
        abort_if($zip->numFiles > 1500, 422, 'El .zip trae demasiados archivos (máximo 1500).');
        $out = [];
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $st = $zip->statIndex($i);
            $base = basename(str_replace('\\', '/', (string) $st['name']));
            if ($base === '' || str_ends_with($st['name'], '/') || str_starts_with($base, '.') || str_contains($st['name'], '__MACOSX')) {
                continue;
            }
            if (! in_array(strtolower(pathinfo($base, PATHINFO_EXTENSION)), ['png', 'jpg', 'jpeg', 'webp'], true)) {
                continue;
            }
            if ($st['size'] > 8 * 1024 * 1024) {
                $out[] = [$base, null];

                continue;
            }
            $path = tempnam(sys_get_temp_dir(), 'zimg');
            file_put_contents($path, (string) $zip->getFromIndex($i));
            $tmp[] = $path;
            $out[] = [$base, new UploadedFile($path, $base, null, null, true)];
        }
        $zip->close();

        return $out;
    }

    public function removeImage(Request $request, string $id): JsonResponse
    {
        $p = $this->find($request, $id, 'editar');
        $p->image_path && Storage::disk('local')->delete($p->image_path);
        $p->update(['image_path' => null, 'image_mime' => null]);

        return response()->json(self::present($p->refresh()));
    }

    private function find(Request $request, string $id, string $action): Product
    {
        $p = Product::where('tenant_id', $request->user()->tenant_id)->findOrFail($id);
        $this->authorizeOn($request, "productos.{$action}", $p->organization_id);

        return $p;
    }

    private function validated(Request $request, string $org, ?string $ignore = null, bool $partial = false): array
    {
        $r = $partial ? 'sometimes' : 'required';
        $d = $request->validate([
            'name' => [$r, 'string', 'max:150'], 'kind' => ['sometimes', 'in:'.implode(',', Product::KINDS)], 'brand' => ['nullable', 'string', 'max:120'], 'sku' => ['nullable', 'string', 'max:60'],
            'aliases' => ['sometimes', 'array', 'max:30'], 'aliases.*' => ['string', 'max:150'],
            'color' => ['nullable', 'regex:/^#[0-9a-fA-F]{6}$/'], 'units_per_box' => ['sometimes', 'integer', 'min:1', 'max:1000'], 'sort' => ['sometimes', 'integer'], 'active' => ['sometimes', 'boolean'],
        ]);
        if (isset($d['name']) && Product::where('organization_id', $org)->whereRaw('lower(name) = ?', [mb_strtolower($d['name'])])->when($ignore, fn ($q) => $q->where('id', '!=', $ignore))->exists()) {
            abort(422, 'Ya existe un producto con ese nombre.');
        }
        if (isset($d['aliases'])) {
            $d['aliases'] = array_values(array_unique(array_filter(array_map('trim', $d['aliases']))));
        }

        return $d;
    }

    public static function present(Product $p): array
    {
        return ['id' => $p->id, 'name' => $p->name, 'kind' => $p->kind, 'brand' => $p->brand, 'sku' => $p->sku, 'aliases' => $p->aliases ?? [], 'color' => $p->color,
            'units_per_box' => $p->units_per_box, 'sort' => $p->sort, 'active' => $p->active, 'image' => self::imageUrl($p)];
    }

    public static function imageUrl(Product $p): ?string
    {
        return $p->image_path ? URL::temporarySignedRoute('media.product', now()->startOfHour()->addHours(12), ['product' => $p->id, 'v' => $p->updated_at?->timestamp], absolute: false) : null;
    }
}
