<?php

namespace App\Imports;

use App\Models\Product;
use Illuminate\Database\Eloquent\Model;

/** Catálogo maestro de productos del cliente (propios y de la competencia): nombre, marca, SKU, equivalencias con cada cadena, color y unidades por caja. La imagen se sube aparte, en Productos. */
class ProductTarget extends SelloutTarget
{
    public function key(): string { return 'products'; }
    public function label(): string { return 'Catálogo de productos'; }
    public function permission(): string { return 'productos'; }
    public function extraOptions(): array { return []; }

    public function fields(): array
    {
        return [
            'name' => ['label' => 'Producto', 'required' => true, 'synonyms' => ['nombre', 'nombre producto', 'producto'], 'example' => 'Minga Loca'],
            'kind' => ['label' => 'Tipo (Propio / Competencia)', 'synonyms' => ['tipo', 'tipo producto', 'propio competencia'], 'example' => 'Propio'],
            'brand' => ['label' => 'Marca', 'synonyms' => ['marca', 'fabricante'], 'example' => 'LOA'],
            'sku' => ['label' => 'SKU / código', 'synonyms' => ['sku', 'codigo', 'codigo producto', 'ean', 'cod producto'], 'example' => '7801234567890'],
            'aliases' => ['label' => 'Equivalencias (separadas por ; o coma)', 'synonyms' => ['equivalencias', 'alias', 'nombres en cadenas', 'textos'], 'example' => 'minga; minga loca ipa'],
            'color' => ['label' => 'Color (#RRGGBB)', 'synonyms' => ['color', 'color hex'], 'example' => '#eb6834'],
            'units_per_box' => ['label' => 'Unidades por caja', 'synonyms' => ['unidades por caja', 'un por caja', 'caja'], 'example' => '12'],
            'active' => ['label' => 'Activo (Sí/No)', 'synonyms' => ['activo', 'estado', 'vigente'], 'example' => 'Sí'],
        ];
    }

    public function denyCreate(ImportContext $ctx, array $data): ?string
    {
        return $ctx->canOnOrg('productos.crear', $this->org($ctx)) ? null : 'El cliente está fuera de su alcance.';
    }

    public function denyUpdate(ImportContext $ctx, Model $existing, array $data): ?string
    {
        return $ctx->canOnOrg('productos.editar', $existing->organization_id) ? null : 'El registro existente está fuera de su alcance.';
    }

    public function normalize(array $raw, ImportContext $ctx): array
    {
        $data = [];
        $errors = [];
        if (! $this->org($ctx)) {
            $errors['*'] = 'Elija el cliente (marca) en las opciones de la carga.';
        }
        if ($v = $this->required($raw, 'name', $errors)) {
            mb_strlen($v) > 150 ? $errors['name'] = 'Máximo 150 caracteres.' : $data['name'] = $v;
        }
        if (($k = trim((string) ($raw['kind'] ?? ''))) !== '') {
            $kn = Cast::norm($k);
            if (in_array($kn, ['propio', 'propios', 'own', 'mio', 'marca propia'], true)) {
                $data['kind'] = 'own';
            } elseif (in_array($kn, ['competencia', 'competidor', 'competitor', 'competidora'], true)) {
                $data['kind'] = 'competitor';
            } else {
                $errors['kind'] = 'Use «Propio» o «Competencia».';
            }
        }
        foreach (['brand' => 120, 'sku' => 60] as $f => $max) {
            if (($v = trim((string) ($raw[$f] ?? ''))) !== '') {
                mb_strlen($v) > $max ? $errors[$f] = "Máximo {$max} caracteres." : $data[$f] = $v;
            }
        }
        if (($a = trim((string) ($raw['aliases'] ?? ''))) !== '') {
            $data['aliases'] = array_values(array_unique(array_filter(array_map('trim', preg_split('/[;,|]/', $a)))));
        }
        if (($c = trim((string) ($raw['color'] ?? ''))) !== '') {
            $c = str_starts_with($c, '#') ? $c : '#'.$c;
            preg_match('/^#[0-9a-fA-F]{6}$/', $c) ? $data['color'] = strtolower($c) : $errors['color'] = 'Color inválido (use #RRGGBB, p. ej. #2a78d6).';
        }
        if (($u = trim((string) ($raw['units_per_box'] ?? ''))) !== '') {
            ctype_digit($u) && (int) $u >= 1 && (int) $u <= 1000 ? $data['units_per_box'] = (int) $u : $errors['units_per_box'] = 'Debe ser un entero entre 1 y 1000.';
        }
        if (($s = trim((string) ($raw['active'] ?? ''))) !== '') {
            $st = Cast::status($s);
            $st ? $data['active'] = $st === 'active' : $errors['active'] = 'Use Sí / No.';
        }

        return [$data, $errors];
    }

    public function findExisting(ImportContext $ctx, array $data): ?Model
    {
        return Product::where('organization_id', $this->org($ctx))->whereRaw('lower(name) = ?', [mb_strtolower($data['name'] ?? '')])->first();
    }

    public function dedupeKey(array $data): ?string { return isset($data['name']) ? Cast::norm($data['name']) : null; }

    public function create(ImportContext $ctx, array $data): Model
    {
        return Product::create($data + ['tenant_id' => $ctx->tenantId(), 'organization_id' => $this->org($ctx)]);
    }
}
