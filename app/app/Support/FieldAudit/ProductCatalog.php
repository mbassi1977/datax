<?php

namespace App\Support\FieldAudit;

use App\FieldAudit\QuestionTypes;
use App\Http\Controllers\Api\V1\ProductController;
use App\Models\FieldAudit;
use App\Models\Product;

/** Productos del catálogo maestro que ofrece una auditoría/levantamiento en sus preguntas de tipo producto. */
class ProductCatalog
{
    public static function hasProductQuestions(array $structure): bool
    {
        foreach ($structure['sections'] ?? [] as $s) {
            foreach ($s['questions'] ?? [] as $q) {
                if (in_array($q['type'] ?? '', QuestionTypes::PRODUCT, true)) {
                    return true;
                }
            }
        }

        return false;
    }

    /** id => tipo de los productos activos del cliente (lo que se puede elegir al responder). */
    public static function allowed(FieldAudit $audit): array
    {
        return Product::where('tenant_id', $audit->tenant_id)->where('organization_id', $audit->organization_id)->where('active', true)->pluck('kind', 'id')->all();
    }

    /** Lista para pintar el formulario: los activos más los ya elegidos en respuestas (aunque luego se hayan desactivado o eliminado). */
    public static function forAudit(FieldAudit $audit, array $answerValues = []): array
    {
        if (! self::hasProductQuestions($audit->structure ?? [])) {
            return [];
        }
        $chosen = [];
        foreach ($answerValues as $v) {
            foreach ((array) $v as $x) {
                is_string($x) && $chosen[] = $x;
            }
        }

        return Product::withTrashed()->where('tenant_id', $audit->tenant_id)->where('organization_id', $audit->organization_id)
            ->where(fn ($q) => $q->where(fn ($w) => $w->where('active', true)->whereNull('deleted_at'))->orWhereIn('id', $chosen))
            ->orderBy('sort')->orderBy('name')->get()
            ->map(fn ($p) => ['id' => $p->id, 'name' => $p->name, 'brand' => $p->brand, 'kind' => $p->kind, 'color' => $p->color, 'image' => ProductController::imageUrl($p)])->values()->all();
    }
}
