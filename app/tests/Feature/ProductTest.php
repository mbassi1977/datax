<?php

namespace Tests\Feature;

use App\Models\Organization;
use App\Models\Tenant;
use App\Models\User;
use Database\Seeders\SecuritySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProductTest extends TestCase
{
    use RefreshDatabase;

    private Tenant $tenant;
    private Organization $loa;
    private Organization $other;
    private string $branch;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        $this->seed(SecuritySeeder::class);
        $this->tenant = Tenant::create(['name' => 'T1', 'slug' => 't1']);
        $this->loa = Organization::create(['tenant_id' => $this->tenant->id, 'legal_name' => 'LOA']);
        $this->other = Organization::create(['tenant_id' => $this->tenant->id, 'legal_name' => 'Otra']);
        $this->branch = (string) Str::uuid();
        DB::table('core.branches')->insert(['id' => $this->branch, 'tenant_id' => $this->tenant->id, 'organization_id' => $this->loa->id, 'name' => 'Almacén Centro', 'created_at' => now(), 'updated_at' => now()]);
    }

    private function user(string $profile, string $scope = 'global', ?string $scopeId = null): User
    {
        $u = User::create(['tenant_id' => $this->tenant->id, 'email' => Str::random(6).'@t.cl', 'password' => 'Secreto-12345']);
        DB::table('security.user_profiles')->insert(['id' => (string) Str::uuid(), 'user_id' => $u->id, 'profile_id' => DB::table('security.profiles')->where('code', $profile)->value('id'),
            'scope_type' => $scope, 'scope_id' => $scopeId, 'created_at' => now(), 'updated_at' => now()]);

        return $u;
    }

    private function as(User $u): static
    {
        $this->app['auth']->forgetGuards();

        return $this->actingAs($u, 'sanctum');
    }

    public function test_master_catalog_crud_kinds_scope_and_permissions(): void
    {
        $admin = $this->user('admin');
        $this->as($admin);
        $own = $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'Minga Loca', 'brand' => 'LOA', 'sku' => '780', 'aliases' => ['minga']])->assertCreated()->assertJsonPath('kind', 'own')->json();
        $rival = $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'Kunstmann Torobayo', 'kind' => 'competitor', 'brand' => 'Kunstmann'])->assertCreated()->assertJsonPath('kind', 'competitor')->json();
        $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'minga loca'])->assertStatus(422);              // nombre repetido
        $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'X', 'kind' => 'otro'])->assertStatus(422);

        $this->getJson('/api/v1/products?organization_id='.$this->loa->id)->assertJsonCount(2);
        $this->getJson('/api/v1/products?organization_id='.$this->loa->id.'&kind=competitor')->assertJsonCount(1)->assertJsonPath('0.id', $rival['id']);
        $this->getJson('/api/v1/products?organization_id='.$this->loa->id.'&q=kunst')->assertJsonCount(1);
        $this->getJson('/api/v1/products?organization_id='.$this->other->id)->assertJsonCount(0);                                       // cada cliente su catálogo

        // Sell-out solo ve los propios
        $ds = $this->getJson('/api/v1/sellout/dataset?organization_id='.$this->loa->id)->assertOk();
        $this->assertSame([$own['id']], collect($ds->json('products'))->pluck('id')->all());

        // alcance: un usuario acotado a otra organización no ve ni toca el catálogo ajeno
        $limited = $this->user('admin', 'organization', $this->other->id);
        $this->as($limited)->getJson('/api/v1/products?organization_id='.$this->loa->id)->assertForbidden();
        $this->putJson("/api/v1/products/{$own['id']}", ['name' => 'Hack'])->assertForbidden();
        // sin permiso (auditor) no hay acceso
        $this->as($this->user('auditor'))->getJson('/api/v1/products?organization_id='.$this->loa->id)->assertForbidden();
    }

    public function test_bulk_image_upload_matches_files_to_products_by_sku(): void
    {
        $this->as($this->user('admin'));
        $o = '?organization_id='.$this->loa->id;
        $a = $this->postJson('/api/v1/products'.$o, ['name' => 'Aceite A', 'sku' => '301208'])->assertCreated()->json();
        $this->postJson('/api/v1/products'.$o, ['name' => 'Queso 1', 'sku' => '308136'])->assertCreated();
        $this->postJson('/api/v1/products'.$o, ['name' => 'Queso 2', 'sku' => '308136'])->assertCreated();
        $png = fn (string $n) => \Illuminate\Http\UploadedFile::fake()->image($n, 40, 80);

        $zipPath = tempnam(sys_get_temp_dir(), 'zt');
        $zip = new \ZipArchive;
        $zip->open($zipPath, \ZipArchive::OVERWRITE);
        $keep = [$png('x.png'), $png('y.png'), $png('z.png')];
        $zip->addFile($keep[0]->getRealPath(), 'imagenes/301208.png');
        $zip->addFile($keep[1]->getRealPath(), 'imagenes/999999.png');
        $zip->addFile($keep[2]->getRealPath(), '__MACOSX/._301208.png');
        $zip->addFromString('imagenes/nota.txt', 'hola');
        $zip->close();

        $r = $this->postJson('/api/v1/products/images'.$o, ['file' => new \Illuminate\Http\UploadedFile($zipPath, 'imgs.zip', 'application/zip', null, true), 'files' => [$png('308136.png'), \Illuminate\Http\UploadedFile::fake()->create('301209.png', 1, 'image/png')]])->assertOk();
        $r->assertJsonPath('updated', 1)->assertJsonPath('total', 4);
        $st = collect($r->json('items'))->pluck('status', 'file');
        $this->assertSame('ok', $st['301208.png']);
        $this->assertSame('sin_producto', $st['999999.png']);
        $this->assertSame('ambiguo', $st['308136.png']);
        $this->assertSame('sin_producto', $st['301209.png']);
        $this->assertNotNull(collect($this->getJson('/api/v1/products'.$o)->json())->firstWhere('id', $a['id'])['image']);

        // sin permiso de edición no se puede
        $this->as($this->user('auditor'))->postJson('/api/v1/products/images'.$o, ['files' => [$png('301208.png')]])->assertForbidden();
    }

    public function test_product_import_with_kind_brand_and_sku(): void
    {
        $this->as($this->user('admin'));
        $csv = "Producto;Tipo;Marca;SKU\nMinga Loca;Propio;LOA;111\nTorobayo;Competencia;Kunstmann;222\nRara;Otro;X;1\n";
        $up = $this->post('/api/v1/imports', ['file' => \Illuminate\Http\UploadedFile::fake()->createWithContent('p.csv', $csv), 'target' => 'products'], ['Accept' => 'application/json']);
        $this->assertContains($up->status(), [200, 201], $up->getContent());
    }

    public function test_product_questions_validate_against_the_catalog_and_reach_the_field_app(): void
    {
        $admin = $this->user('admin');
        $c1 = $this->user('auditor');
        $this->as($admin);
        $own = $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'Minga Loca'])->json('id');
        $rival = $this->postJson('/api/v1/products?organization_id='.$this->loa->id, ['name' => 'Torobayo', 'kind' => 'competitor'])->json('id');
        $foreign = $this->postJson('/api/v1/products?organization_id='.$this->other->id, ['name' => 'Ajeno'])->json('id');

        $tpl = $this->postJson('/api/v1/audit-templates', ['name' => 'Bench', 'structure' => ['sections' => [['id' => 's1', 'title' => 'Góndola', 'questions' => [
            ['id' => 'q1', 'text' => 'Productos propios presentes', 'type' => 'multi_product', 'product' => ['kind' => 'own']],
            ['id' => 'q2', 'text' => 'Competidor principal', 'type' => 'product', 'product' => ['kind' => 'competitor']],
            ['id' => 'q3', 'text' => 'Cualquiera', 'type' => 'multi_product', 'required' => false],
        ]]]]])->assertCreated();
        $this->assertSame('competitor', $tpl->json('structure.sections.0.questions.1.product.kind'));
        $this->assertSame('all', $tpl->json('structure.sections.0.questions.2.product.kind'));
        $tid = $tpl->json('id');
        $this->postJson("/api/v1/audit-templates/{$tid}/publish")->assertOk();

        // Excel: ida y vuelta conserva el tipo y el filtro
        $x = $this->get("/api/v1/audit-templates/{$tid}/export");
        $x->assertOk();
        $f = tempnam(sys_get_temp_dir(), 'tp').'.xlsx';
        file_put_contents($f, $x->baseResponse instanceof \Symfony\Component\HttpFoundation\StreamedResponse ? $x->streamedContent() : $x->getContent());
        $parsed = \App\FieldAudit\TemplateExcel::parse($f);
        $this->assertSame([], $parsed['errors']);
        $qs = $parsed['structure']['sections'][0]['questions'];
        $this->assertSame(['multi_product', 'own'], [$qs[0]['type'], $qs[0]['product']['kind']]);
        $this->assertSame(['product', 'competitor'], [$qs[1]['type'], $qs[1]['product']['kind']]);

        $aid = $this->postJson('/api/v1/audits', ['template_id' => $tid, 'organization_id' => $this->loa->id, 'branch_id' => $this->branch, 'auditor_id' => $c1->id, 'scheduled_for' => '2026-12-05'])->assertCreated()->json('id');
        $this->as($c1)->postJson("/api/v1/audits/{$aid}/start")->assertOk();

        // el formulario trae el catálogo del cliente (y no el de otro)
        $show = $this->getJson("/api/v1/audits/{$aid}")->assertOk();
        $this->assertEqualsCanonicalizing([$own, $rival], collect($show->json('products'))->pluck('id')->all());

        $put = fn (array $answers) => $this->putJson("/api/v1/audits/{$aid}/answers", ['answers' => $answers]);
        $put([['question_id' => 'q1', 'value' => [$own]], ['question_id' => 'q2', 'value' => $rival]])->assertOk();
        $put([['question_id' => 'q1', 'value' => [$rival]]])->assertStatus(422);                       // competidor donde se piden propios
        $put([['question_id' => 'q2', 'value' => $own]])->assertStatus(422);                           // propio donde se pide competidor
        $put([['question_id' => 'q1', 'value' => [$foreign]]])->assertStatus(422);                     // de otro cliente
        $put([['question_id' => 'q1', 'value' => 'no-es-lista']])->assertStatus(422);
        $this->assertEquals([$own], DB::table('fieldaudit.answers')->where('audit_id', $aid)->where('question_id', 'q1')->value(DB::raw("value")) ? json_decode(DB::table('fieldaudit.answers')->where('audit_id', $aid)->where('question_id', 'q1')->value('value'), true) : null);

        // app offline: el pull trae los productos junto con la plantilla
        $pull = $this->getJson('/api/v1/sync/field/pull')->assertOk();
        $this->assertEqualsCanonicalizing([$own, $rival], collect($pull->json('audits.0.products'))->pluck('id')->all());

        // envío: enviar ok y un producto con respuestas no se puede eliminar
        $this->postJson("/api/v1/audits/{$aid}/submit")->assertOk();
        $this->as($admin)->deleteJson("/api/v1/products/{$own}")->assertStatus(409);
    }
}
