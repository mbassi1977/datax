<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * El catálogo de productos pasa de ser del módulo Sell-out a ser un maestro compartido (esquema master):
     * lo usan Sell-out, los levantamientos y lo que venga. La tabla se MUEVE (no se copia): los ids y las
     * claves foráneas de ventas/metas siguen valiendo, y no se pierde ningún dato.
     */
    public function up(): void
    {
        DB::statement('create schema if not exists master');
        DB::statement('alter table sellout.products set schema master');
        Schema::table('master.products', function (Blueprint $t) {
            $t->string('kind', 12)->default('own');          // own = del cliente · competitor = competencia
            $t->string('brand', 120)->nullable();
            $t->string('sku', 60)->nullable();
            $t->index(['organization_id', 'kind']);
        });
    }

    public function down(): void
    {
        Schema::table('master.products', function (Blueprint $t) {
            $t->dropIndex(['organization_id', 'kind']);
            $t->dropColumn(['kind', 'brand', 'sku']);
        });
        DB::statement('alter table master.products set schema sellout');
    }
};
