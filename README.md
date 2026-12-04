# datax — HRX

Plataforma de gestión organizacional. Ver `CLAUDE.md` y `docs/`.

## Desarrollo
```bash
docker compose up -d                      # PostgreSQL + Redis
cd app && composer install && cp .env.example .env && php artisan key:generate
# .env: DB_CONNECTION=pgsql DB_HOST=127.0.0.1 DB_DATABASE=hrx DB_USERNAME=hrx DB_PASSWORD=hrx_dev
php artisan migrate --seed
php artisan db:seed --class=DemoSeeder    # tenant "demo", admin@demo.cl (solo desarrollo)
php artisan serve
php artisan test                          # requiere una base `hrx_test` en el mismo PostgreSQL
```

## Interfaz web
Código en `web/` (React + TypeScript + Vite). Se compila a `app/public/ui` (versionado, para no exigir Node en el servidor)
y Laravel la sirve en `/`. Para modificarla: `cd web && npm install && npm run build` (o `npm run dev` con la API en :8000).

## API v1
| Método | Ruta | Permiso |
|---|---|---|
| POST | `/api/v1/auth/login` (`tenant`, `email`, `password`) | — |
| POST | `/api/v1/auth/logout` | token |
| GET | `/api/v1/me` | token |
| GET/POST/PUT/DELETE | `/api/v1/organizations[/{id}]` | `organizaciones.ver/crear/editar/eliminar` |
| GET/POST/PUT/DELETE | `/api/v1/branches[/{id}]` | `sucursales.*` |
| GET/POST/PUT/DELETE | `/api/v1/areas[/{id}]` | `areas.*` |
| GET/POST/PUT/DELETE | `/api/v1/cost-centers[/{id}]` | `centros_costo.*` |
| GET/POST/PUT/DELETE | `/api/v1/people[/{id}]` | `personas.*` |
| GET/POST/PUT/DELETE | `/api/v1/projects[/{id}]` | `proyectos.*` |
| GET/POST/PUT/DELETE | `/api/v1/users[/{id}]` | `usuarios.*` |
| GET | `/api/v1/profiles` | `perfiles.ver` |
| GET/POST | `/api/v1/users/{id}/profiles` | `usuarios.ver` / `usuarios.editar` |
| DELETE | `/api/v1/users/{id}/profiles/{asignación}` | `usuarios.editar` |
| POST | `/api/v1/me/password` | token |

### Auditoría en terreno
Esquema `fieldaudit`. Flujo: **plantilla** (borrador → publicada → archivada; secciones y preguntas de 10 tipos: Sí/No/N/A, escala, selección única o
múltiple, número, texto, fecha, foto, firma, GPS) → **asignación** a un auditor para una empresa/local (guarda una copia de la plantilla: editarla después no
altera lo asignado) → **ejecución** (`start` → respuestas en lote idempotentes `PUT audits/{id}/answers` con `client_updated_at` → evidencias
`POST audits/{id}/evidence` con `client_id` → `submit`) → **revisión** (`approve` / `return`; nunca el propio auditor) → **hallazgos** con plan de acción.

*Levantar información, no puntuar.* El puntaje es opcional (`scoring_enabled` en la plantilla, apagado por defecto). Lo que sí se detecta son los
**hallazgos**: cada pregunta define qué respuesta es un problema (yes_no: Sí/No/N/A marcadas; escala: nota ≤ umbral; selección: opciones marcadas; número: fuera del
rango aceptable) y su **severidad** (baja/media/alta/crítica). Puede exigir foto y/o comentario cuando hay hallazgo. Al enviar, cada hallazgo se registra con su plan de acción.
Con puntaje activado además se calcula: Sí=100/No=0 (N/A excluido), escala proporcional, opciones con puntaje, promedio ponderado por pregunta y sección, y resultado vs. mínimo.

*Árbol de decisiones.* Una sección o pregunta puede llevar `show_if: {mode: all|any, conditions: [{question, op: equals|not_equals|any_of, value}]}`.
Solo depende de preguntas anteriores; mientras la pregunta de la que depende no esté respondida (o esté oculta) no se muestra. Lo oculto no es obligatorio, no puntúa
ni genera hallazgos (el servidor y la interfaz calculan lo mismo).

Permisos: `plantillas_auditoria.*` (escribir exige alcance global), `auditorias.ver|crear|editar|eliminar|ejecutar|aprobar`, `hallazgos.*`; el perfil de sistema
**Auditor en terreno** puede ejecutar. Quien no puede asignar ni aprobar solo ve sus auditorías. Endpoints: `audit-templates`, `audits`, `audits/auditors`, `findings`.

### Verificación en dos pasos (MFA)
TOTP estándar (Google/Microsoft Authenticator, Authy, 1Password…). `POST me/mfa/setup` → `POST me/mfa/confirm` (devuelve 10 códigos de
recuperación, una sola vez) · `DELETE me/mfa` y `POST me/mfa/recovery-codes` exigen contraseña y código. Con MFA activa, `auth/login`
responde `{mfa_required, mfa_token}` (válido 5 min) y `POST auth/mfa` (`code` o `recovery_code`) entrega el token. Un código TOTP no se
puede reutilizar; tras 5 fallos hay bloqueo de 5 minutos. El secreto se guarda cifrado y los códigos de recuperación solo como hash.
Si la empresa activa `security.mfa_required`, quien no tenga MFA solo puede ver `/me`, activarla o salir (`403 mfa_enrollment_required`).
`DELETE users/{id}/mfa` (`usuarios.editar`) la restablece y cierra las sesiones del usuario.

### Configuración (tenant y empresa)
`GET|PUT settings[?organization_id=]`, `POST|DELETE settings/logo` (`configuracion.*`). Valor efectivo = empresa → general → defecto.
Parámetros: nombre visible, color principal, logo, zona horaria, formato de fecha, política de contraseñas (largo mínimo, símbolo,
mayúsculas/minúsculas) y MFA obligatorio. `null` elimina el valor propio y hereda. Editar el nivel general exige alcance global; el de una
empresa, alcance sobre ella. `/me` entrega los valores efectivos (`settings`) y la interfaz aplica color, nombre, logo y zona horaria.

### Auditoría
`GET audit-events[?q&action&entity_type&user_id&from&to]`, `GET audit-events/{id}` (valores antes/después), `GET audit-events/meta`,
`GET audit-events/export` (CSV; la exportación queda registrada). Exige `auditoria.ver` con alcance global.

### Holdings
`GET|POST|PUT|DELETE holdings[/{id}]` (`holdings.*`; escribir exige alcance global). Un holding con organizaciones no se elimina.
Es uno de los alcances posibles al asignar un perfil.

### Catálogos
`GET catalogs` (tipos), `GET catalogs/{key}/items`, `GET catalogs/{key}/options` (opciones activas para formularios; cualquier usuario),
`POST|PUT|DELETE catalogs[/{key}]` (constructor de catálogos del tenant) y `POST|PUT|DELETE catalogs/{key}/items[/{id}]` (`catalogos.*`,
escribir exige alcance global). Los del sistema (regiones, nacionalidades, industrias, sexo, cargos) son de solo lectura, y los marcados
«abiertos» admiten entradas propias del tenant. Los formularios los usan como sugerencias (se puede escribir otro valor).

### Perfiles, avatares y galerías
- `GET /permissions`, `POST|PUT|DELETE /profiles[/{id}]` (`perfiles.*`): perfiles propios del tenant; los de sistema son de solo lectura; solo se
  pueden incluir permisos que quien edita ya posee; un perfil asignado a usuarios no se elimina.
- Mi avatar (cualquier usuario): `GET|PUT|POST|DELETE /me/avatar` — elegir de las galerías de su empresa (`avatar_id`), subir foto
  (JPG/PNG/WebP ≤ 4 MB; se recorta a 256×256 WebP y se eliminan los metadatos) o quitarlo. `avatar_url` viene en `/me` y en `/users`.
- Galerías (`avatares.*`, escribir exige alcance global): `/avatar-collections` (CRUD, `is_global` u `organization_ids` para asignarlas a
  empresas), `POST /avatar-collections/{id}/avatars` (`files[]`, JPG/PNG/WebP/SVG ≤ 1 MB), `PUT|DELETE /avatars/{id}`.
  Las colecciones del sistema («Clásicos») no se editan. Las imágenes viven en disco privado y se sirven con URL firmada
  (`/api/v1/media/...`) con CSP `sandbox`, de modo que un SVG no puede ejecutar código. Requiere `php-gd`.

### Importador universal (Excel / CSV)
`.xlsx` o `.csv` (`;` `,` o tabulador; UTF-8 o Windows-1252), máx. 5 MB y 5.000 filas. Flujo en la web: *Datos → Importaciones*.
Por API: `GET imports/targets` → `POST imports` (multipart `target`, `file`, `template_id?`; devuelve columnas, vista previa y mapeo sugerido)
→ `POST imports/{id}/run` (`mode: simulate|commit`, `mapping` campo→índice de columna, `update_existing`, `on_error: skip|abort`,
`organization_id?`, `save_template_as?`) → `GET imports[/{id}]`. Destinos: `organizations` y `people`; los registros existentes se
detectan por RUT. Respeta permisos y alcance: cada fila se valida contra lo que el usuario puede crear o editar.
**Nombres:** Personas guarda `first_name` (nombres), `last_name` (apellido paterno) y `second_last_name` (materno). Si el archivo trae
una sola columna de nombre completo, se separa con `NameSplitter` (coma, orden detectado con listas de nombres y apellidos
frecuentes, partículas como «De la»). Cada fila queda con confianza alta (silenciosa), media (se carga y se avisa) o baja
(error hasta corregirla en la tabla de revisión; la corrección viaja en `name_overrides` por número de fila). `name_format`:
`auto | names_first | surnames_first | comma`.
Los archivos subidos se borran al terminar; `php artisan imports:prune` (diario) elimina los abandonados. Requiere `php-zip` para `.xlsx`.

Asignar perfil: `{profile, scope_type, scope_id, valid_from?, valid_until?}`. Solo se puede asignar un perfil cuyos permisos
y alcance ya se poseen (sin escalamiento), y `superadmin` solo lo asigna un superadmin. Suspender un usuario o cambiarle la
clave cierra sus sesiones.

Los listados aceptan `?q=` (búsqueda) y `?organization_id=`. Los registros sin organización (personas) solo son visibles con alcance global.

Autenticación: `Authorization: Bearer <token>`. Perfil activo opcional: header `X-Profile: <código>`.
Los resultados se filtran por tenant y por alcance del perfil (global, holding, organización, sucursal, área, proyecto).
Crear organizaciones exige alcance global. Todo cambio queda en `audit.audit_events`.


## Plantillas en Excel
`GET /api/v1/audit-templates/sample` descarga un ejemplo; `POST /api/v1/audit-templates/import` (multipart `file`, `mode=preview|create`)
valida el .xlsx y devuelve errores por hoja/fila (o crea la plantilla en borrador); `GET /api/v1/audit-templates/{id}/export` descarga cualquier
plantilla en el mismo formato (se puede editar y volver a cargar).

## Importaciones
Destinos: holdings, organizaciones, sucursales, áreas (con «Área superior»), centros de costo, proyectos y personas.
Orden recomendado: holdings → organizaciones → sucursales → áreas → centros de costo → personas → proyectos.

## Correo
Todo el correo sale por `App\Support\Mail\MailService` (bitácora en `audit.mail_log`, plantillas en español en `MailTemplates`).
Qué envía hoy: recuperar contraseña, invitación/acceso de usuario (botón «Enviar acceso»), auditoría asignada/devuelta/aprobada.
Configuración (`.env`): `MAIL_MAILER` + credenciales del proveedor, `MAIL_FROM_ADDRESS` (dirección verificada en el proveedor),
`APP_URL` (los enlaces de los correos se arman con esta URL). Nombre del remitente y «Responder a» se ajustan en Configuración → Correo.
Recomendación: proveedor transaccional por API (Postmark, o Resend/Amazon SES por costo) con dominio propio verificado (SPF/DKIM/DMARC);
en producción `HRX_MAIL_QUEUE=true` y un worker (`php artisan queue:work`) bajo systemd para reintentos.

## Sell-out (módulo)
Venta en sala de un **cliente** (marca) en las cadenas de retail: tablero con resumen, mapa de salas, entorno de cada sala (las más cercanas con distancia), metas, alertas y solicitudes del cliente.

- **Datos por cliente** (la organización dueña): catálogo de productos (nombre, equivalencias por cadena, color, diseño/imagen, unidades por caja), cadenas, salas (con dirección y ubicación), ventas por sala/producto/período, metas mensuales en cajas.
- **Carga** desde Importaciones: «Sell-out · Salas» (cadena, código, nombre, dirección → ubicación por la comuna de la dirección), «Sell-out · Ventas» (acepta los formatos de Cencosud, Tottus, Unimarc/SMU y Walmart tal como vienen; varias hojas por archivo; día/semana → mes; recargar un período lo reemplaza; crea las salas que falten) y «Sell-out · Metas». Primero se define el catálogo de productos (con sus alias) en Sell-out → Catálogo.
- **Permisos** (`sellout.ver|crear|editar|campo`, `sellout_solicitudes.ver|crear|atender`) y perfiles `supervisor_sellout` (fotos, comentarios, atiende solicitudes) y `cliente_sellout` (solo mira y solicita). Todo se acota por la organización del alcance.
- **Solicitudes**: pendiente → atendida (el supervisor **debe** explicar qué hizo; foto opcional; se avisa por correo al cliente) → cerrada (conforme) o reabierta. Queda historial.
- **Mapas**: límites oficiales de regiones y comunas incluidos; se arrastran y acercan; capa de calles configurable en Configuración → Mapas (por defecto OpenStreetMap; para mucho tráfico use un proveedor con contrato). Las salas se ubican por comuna hasta que se corrige su latitud/longitud (queda «exacta»); un geocodificador por dirección es el siguiente paso.
- API (`/api/v1/sellout/...`): `clients`, `dataset`, `chains`, `products` (+`/image`), `points` (+`/detail`, `/notes`, `/photos`), `requests` (+`/respond`, `/close`, `/reopen`). El tablero calcula períodos y comparaciones en el navegador a partir de `dataset` (ideal hasta unos cientos de salas por cliente).
- Servidor: la base necesita el esquema `sellout` (migración) y, si `DB_SEARCH_PATH` está fijado en `.env`, agregarlo; para cargas grandes subir `upload_max_filesize`/`post_max_size` (60 MB) y `memory_limit`.


## Levantamientos en terreno (app offline)

Campañas (`/surveys`) que reparten una plantilla publicada entre varios locales y colectores; cada local es una auditoría con su copia de la plantilla.
Permisos `levantamientos.{ver,crear,editar,eliminar}`; el colector solo necesita `auditorias.ejecutar`.

- `POST /surveys`, `POST /surveys/{id}/assign` (`assignments:[{branch_id,auditor_id}]`), `POST /surveys/{id}/close`, `GET /surveys/{id}` (avance por local).
- **Sincronización** (la app trabaja sin conexión):
  1. `GET /sync/field/pull[?since=ISO]` → mis levantamientos con plantilla, respuestas y `evidence_client_ids`; `active_ids` (lo ausente se borra del dispositivo);
     `can.{read_branches,create_branches}` y `branches` (según permisos `sucursales.*` y alcance); `open_surveys`.
  2. `POST /sync/field/push` `{ops:[...]}` en orden, máx. 100. Cada op lleva `op_id` (UUID del dispositivo): `start`, `answers` (con `client_updated_at`), `submit`,
     `branch` (crea una sucursal hallada en terreno; con `survey_id` abre ese local para el colector). Resultado por op: `ok` | `rejected` (no reintentar) | `retry`.
     Reenviar un `op_id` devuelve el mismo resultado (`duplicate:true`).
  3. Fotos: `POST /audits/{id}/evidence` con `client_id` (idempotente). Orden recomendado: start/answers → fotos → submit.

## Catálogo maestro de productos

`master.products` (antes `sellout.products`, la misma tabla movida) es el catálogo compartido de un cliente: **propios** y **competencia** (`kind`), con marca, SKU, equivalencias por cadena, color e imagen.
Permisos `productos.{ver,crear,editar,eliminar}` con alcance por organización. API: `GET/POST /products?organization_id=` (`kind`, `active`, `q`), `PUT/DELETE /products/{id}`, `POST|DELETE /products/{id}/image`, `POST /products/images` (carga masiva: archivos sueltos `files[]` o un `.zip` en `file`; el nombre del archivo sin extensión debe ser el SKU, p. ej. `301208.png`; informa los no asociados). En la web: Productos → «Cargar imágenes» (envía en tandas). Importador: destino `products` (columnas Producto, Tipo, Marca, SKU, Equivalencias, Color, Unidades por caja, Activo).
Sell-out usa solo los productos propios.

**Preguntas de producto** en plantillas de auditoría/levantamiento: `product` (uno) y `multi_product` (varios), con `product.kind` = `all | own | competitor`. La respuesta es el id (o la lista de ids), validada contra el catálogo activo del cliente de la auditoría. En Excel: tipo «Producto» / «Productos (varios)», columna Opciones = `propios` | `competencia` | vacío. La auditoría y el pull de sincronización incluyen `products` para trabajar sin conexión.
