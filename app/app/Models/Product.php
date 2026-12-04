<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** Producto del catálogo maestro de un cliente (propio o de la competencia). Lo usan Sell-out y los levantamientos. */
class Product extends Model
{
    use HasUuids, SoftDeletes;

    public const KINDS = ['own', 'competitor'];

    protected $table = 'master.products';
    protected $guarded = ['id']; // tenant_id y organization_id los fija el controlador
    protected $hidden = ['image_path'];

    protected function casts(): array
    {
        return ['aliases' => 'array', 'active' => 'boolean'];
    }
}
