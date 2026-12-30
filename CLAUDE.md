# braille-backend

API del proyecto de grado **Solución basada en tecnología para promover la lectoescritura del
sistema Braille en estudiantes con discapacidad visual de Norte de Santander** (Ingeniería de
Sistemas, UFPS; Omar Jaimes y Bryan Vera). El aplicativo web, los paquetes compartidos y el firmware
viven en el repositorio hermano `braille-frontend` (normalmente en `../braille-frontend`).

<!-- Mantener por debajo de ~200 líneas. Si cambia una decisión descrita aquí, actualizar este
archivo en el mismo PR. Lo personal va en CLAUDE.local.md (no versionado). -->

## Contexto que el código no muestra

- La API guarda usuarios, contenidos y progreso. El ciclo de práctica (acorde → evaluación →
  retroalimentación) ocurre en el navegador: esta API recibe los intentos ya evaluados y no está en
  el camino crítico de la retroalimentación. **No** habla con el dispositivo.
- **Usuarios finales:** estudiantes con discapacidad visual y docentes tiflólogos. Los mensajes de
  error los lee un lector de pantalla tal cual.
- **Datos personales de estudiantes (Ley 1581 de 2012):** datos mínimos (sin documento de
  identidad), seudónimos en los reportes de investigación y consentimiento informado.
- Requerimientos que tocan esta API (IDs de la versión 0.6.2 de
  `docs/entregables/especificacion-requerimientos.md`; su Anexo A da las equivalencias con la
  0.5.1): RF-23 (registro de intentos), RF-25 (exportar CSV con seudónimos para la investigación),
  RF-27 (cuentas de estudiantes), RF-28 (exportar en CSV el progreso para el tutor), RF-29 (roles),
  RF-30 (acceso del estudiante con código), RF-31 (grupos), RF-32a y RF-32b (metodología y
  asignación de módulos), RF-33 (panel del tutor), RF-35 (ajustes guardados en la cuenta), RF-38
  (autoregistro, solo adultos), RF-39a y RF-39b (sesiones), RF-41a a RF-41c (módulos propios del
  tutor), RF-42 (metas por sesión), RF-43 (registro del tutor con aprobación), RF-45 (sesión
  guiada), RF-51 (consentimiento), RF-52 (eliminar o anonimizar una cuenta) y RF-56 (acceso del
  tutor y del administrador, recuperación y creación directa de tutores). Los contenidos salen de
  RF-08 (series) y de la tabla del alfabeto (ADR-0006). Hoy solo están el control por rol de RF-29,
  la carga inicial de RF-08, RF-56, sin servicio de correo real, RF-27, de RF-51, el registro de
  la autorización del titular y del acudiente, RF-31, sin el panel, y de RF-45 y RF-39a, la sesión
  guiada ordinaria y la de prueba. De RF-23 está guardar intentos y, de RF-48 y RF-44, las presentaciones, el progreso y el avance. Todo sin pantallas.
- Sin RF en la especificación: la sincronización sin conexión. Si se retoma, primero se agrega
  a la especificación (regla de la raíz: nada se implementa sin un RF).

## Etapa actual: versión de prueba

- Hoy solo existe el **esqueleto**: configuración validada, conexión a PostgreSQL, filtro de
  errores, OpenAPI, un endpoint de salud, las tablas del modelo relacional v2.2, la carga inicial de
  datos, el módulo `contenidos` (la metodología predeterminada, sus módulos y sus signos), el módulo `grupos` (estudiantes
  adultos y menores, sus tutores, su código y los grupos de cada tutor), el módulo `progreso` (la sesión
  guiada ordinaria y la de prueba, con sus intentos) y el módulo
  `identidad`: entrada con correo y contraseña, sesiones de acceso, control por rol, límites de
  intentos, recuperación de la contraseña, creación de tutores y administradores, y el comando del
  primer administrador. Falta el servicio de correo.
- Los PR de esta etapa llevan la etiqueta **`prototipo`** en GitHub (también en `braille-frontend`);
  los de la versión final no la llevan. Las ramas siguen el flujo de la sección Git.

## Stack (versiones exactas en `package.json`)

Node.js ≥ 22.13 · pnpm 10.28 · TypeScript 6 (ESM, `module: nodenext`) · NestJS 12 con adaptador
Fastify 5 · Prisma 7 con `@prisma/adapter-pg` · PostgreSQL 17 · Zod 4 (configuración y entradas de
la API) · Argon2id con `@node-rs/argon2` · OpenAPI con `@nestjs/swagger` · Vitest 4 · oxlint ·
Prettier · Docker · Railway.

## Estructura actual

```text
src/
├── main.ts                 Arranque: carga .env, crea la app Fastify y escucha en 0.0.0.0
├── app.module.ts           Importa los módulos de infraestructura y los de dominio
├── arquitectura.spec.ts    Prueba del orden entre módulos y de sus tablas (ADR-0022)
├── configurar-app.ts       Prefijo /v1, filtro de errores, validación, CORS y Swagger (main, e2e y export)
├── exportar-openapi.ts     Escribe openapi.json sin conectarse a la base
├── cargar-datos.ts         Comando de la carga inicial (`pnpm db:cargar`)
├── carga-inicial/          Catálogo (roles, metodología, módulos y signos), su carga y sus pruebas
├── version.ts              VERSION_API (subirla junto con package.json)
├── config/                 configuracion.ts (Zod), módulo global y su prueba (configuracion.spec.ts)
├── comun/                  FiltroProblemDetails, ValidacionPipe, AdaptadorFastify, roles, acceso.ts, limite.ts, fecha.ts,
│                           nombre.ts, dato-repetido.ts y conflicto.ts
├── identidad/              Sesiones de acceso, su cookie, ControlDeAcceso y /v1/sesion-acceso (ADR-0021);
│                           entrada.service.ts, limites.service.ts, credenciales.ts y crear-administrador.ts;
│                           recuperacion.service.ts, enlaces.service.ts, correo.service.ts y token.ts;
│                           cuentas.service.ts y guardar-cuenta.ts, para /v1/usuarios;
│                           identidad.service.ts (servicio público), codigos.service.ts,
│                           seudonimo.ts y campos-de-cuenta.ts;
│                           tutores.controller.ts, para /v1/tutores
├── contenidos/             contenidos.service.ts (servicio público): metodología predeterminada, módulos y signos
├── grupos/                 grupos.service.ts y /v1/estudiantes: vínculos entre tutores y estudiantes;
│                           grupos-de-tutor.service.ts y /v1/grupos
├── progreso/               sesiones-practica.service.ts, codigos-de-sesion.ts y /v1/sesiones-practica;
│                           intentos.service.ts, intento.ts (forma) y resultado.ts, para sus intentos;
│                           presentaciones.service.ts, avance.ts (progreso) y uso.ts (momento y uso de la práctica)
├── prisma/                 PrismaService (conexión perezosa) y módulo global
├── salud/                  GET /v1/salud: estado de la API y de la base de datos
└── generated/prisma/       Cliente generado por Prisma (no versionado)
prisma/                     schema.prisma (modelo v2.2: 24 tablas) y migraciones
test/*.e2e-spec.ts          E2E con app.inject de Fastify y PrismaService simulado
test/soporte/               App de las pruebas y revisión de rutas (entradas sin esquema, acceso sin declarar)
test/bd/                    Reglas del modelo y acceso contra un PostgreSQL real (`*.bd-spec.ts`)
openapi.json                Contrato publicado (verificado en CI)
docker-compose.yml          db (PostgreSQL) y, con el perfil `completo`, la API
Dockerfile                  Imagen de producción: migrate deploy, carga inicial y node dist/main.js
```

## Comandos (PowerShell)

| Comando                                        | Qué hace                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `pnpm install`                                 | Instala y genera el cliente de Prisma (`postinstall`)             |
| `docker compose up -d db`                      | PostgreSQL de desarrollo en **127.0.0.1:5467**                    |
| `docker compose --profile completo up --build` | Base de datos + API en contenedores                               |
| `pnpm start:dev`                               | API en http://localhost:3000 (`/v1/salud`, `/docs`, `/docs-json`) |
| `pnpm build` / `pnpm start:prod`               | Compila a `dist/` y ejecuta `node dist/main.js`                   |
| `pnpm test` / `pnpm test:watch`                | Unitarias (`src/**/*.spec.ts`)                                    |
| `pnpm test:cov`                                | Unitarias con cobertura (sin umbral configurado)                  |
| `pnpm test:e2e`                                | E2E sobre Fastify (`test/**/*.e2e-spec.ts`), sin BD real          |
| `pnpm test:bd`                                 | Pruebas con PostgreSQL local (ver «Pruebas»)                      |
| `pnpm lint` / `pnpm typecheck`                 | oxlint (`src/` y `test/`) / TypeScript                            |
| `pnpm format` / `pnpm format:check`            | Prettier                                                          |
| `pnpm db:migrar --name <nombre>`               | Crea y aplica una migración en desarrollo                         |
| `pnpm db:desplegar`                            | Aplica migraciones pendientes (CI y producción)                   |
| `pnpm db:cargar`                               | Compila y carga los datos iniciales; se puede repetir             |
| `pnpm administrador:crear`                     | Compila y crea el primer administrador, en una terminal           |
| `pnpm openapi:exportar`                        | Compila y regenera `openapi.json`                                 |

El CI (`.github/workflows/ci.yml`) corre, en este orden: `format:check`, `lint`, `typecheck`,
`test` (con `braille-frontend` descargado), `test:e2e`, `test:bd`, `db:desplegar` sobre un PostgreSQL
vacío, `db:cargar` dos veces y `openapi:exportar` + `git diff` de `openapi.json`. Antes de dar un
cambio por terminado, correr al menos los cinco primeros, y `test:bd` si cambia el esquema o la carga
inicial.

## Variables de entorno

`DATABASE_URL` (obligatoria, URL `postgres://` o `postgresql://`), `ORIGENES_WEB` (CORS, separadas
por coma, sin barra final, ruta ni comodines; por defecto `http://localhost:5173`),
`SECRETO_CODIGOS` (32 caracteres como mínimo; obligatoria en producción y con un valor público por
defecto en las demás), `PORT` (por defecto 3000) y `NODE_ENV`. Se validan en
`src/config/configuracion.ts`; si falta algo, la API no arranca y dice qué corregir.

## Arquitectura (no romper)

- **Monolito modular (ADR-0022):** un módulo NestJS por dominio, en un solo sentido:
  `identidad ← contenidos ← grupos ← progreso ← reportes`. Cada uno usa solo los que están a su
  izquierda. Hoy existen `identidad`, `contenidos`, `grupos` y `progreso`.
- De otro módulo se importan únicamente `<modulo>.module.ts` y `<modulo>.service.ts`, su servicio
  público. No se usan sus tablas ni `forwardRef`. `src/arquitectura.spec.ts` lo comprueba: una tabla
  o una carpeta nueva exige declarar allí su lugar.
- Controladores delgados; la lógica va en los servicios.
- La base de datos se usa solo a través de `PrismaService` (`src/prisma/`).
- La configuración se lee solo desde `src/config/configuracion.ts`, validada con Zod; no leer
  `process.env` en otro lugar (excepción actual: `main.ts`, `cargar-datos.ts`,
  `crear-administrador.ts`, `exportar-openapi.ts` y `prisma.config.ts` cargan `.env` o ponen un
  valor por defecto).
- Todas las rutas van bajo `/v1`. Un cambio incompatible va en `/v2`, no sobre `/v1`.

## Acceso y roles (ADR-0021, RF-29)

- Cada operación declara en su método quién puede usarla, con `src/comun/acceso.ts`:
  `@Roles('TUTOR', …)` exige al menos uno de esos roles y `@Publica()` no exige sesión. Sin
  declarar, o con los dos, responde 500 y no se ejecuta. Una prueba e2e recorre todas las rutas y
  falla.
- Lo que el sitio pide solo, sin una acción de la persona, lleva también `@SinActividad()`. Un GET
  que se abre desde otro sitio tampoco cuenta como actividad: lo decide el control de acceso.
- `@SesionActual()` entrega la sesión ya comprobada. Es el único decorador propio de parámetro
  admitido.
- Sin una sesión vigente responde 401, siempre con el mismo texto; con otro rol, 403.
- Los roles se leen de la base en cada petición y dependen de la credencial (RN-03).
- Ninguna operación que cambie datos usa GET: el control de otros orígenes no lo revisa.
- Un método HTTP nuevo se agrega también a CORS, en `configurar-app.ts`.

## Validación de entradas (ADR-0023)

- Cada `@Body`, `@Query` y `@Param` lleva su esquema de Zod en la opción `schema`. Sin él,
  `ValidacionPipe` responde 500 y no ejecuta la operación. El cuerpo y la consulta se piden completos,
  no por campo (`@Body('campo')`).
- Una prueba e2e recorre todas las rutas (`test/soporte/entradas-sin-esquema.ts`) y falla con una
  entrada sin esquema, un objeto no estricto o un parámetro que evita la validación: `@Req`, `@Res`,
  `@RawBody`, archivos o un decorador propio (salvo `@SesionActual`). Admitir otro exige agregarlo
  allí y revisarlo en el PR.
- Los objetos son estrictos (`z.strictObject`) y cada regla lleva su mensaje en español, sin repetir el
  valor recibido. Una regla sin mensaje responde «Revise este dato.».
- El tipo sale de `z.infer`. Los cuerpos llevan nombre con `.meta({ id })`.
- El esquema no consulta la base de datos: eso lo comprueba el servicio.

## Contrato con el frontend

- `openapi.json` es el contrato que consume `braille-frontend`. Tras cambiar un endpoint o un DTO,
  ejecutar `pnpm openapi:exportar` y subir el archivo en el mismo PR: el CI falla si no coincide.
- Documentar cada endpoint con los decoradores de `@nestjs/swagger`: resumen en español y respuestas
  de error.
- **Sincronización idempotente:** el `id` de cada intento es un UUID generado por el cliente. Reenviarlo
  igual responde `200` y no cambia nada; con otro dato responde `409`. Nunca se sobrescribe.

## Errores

- Siempre _Problem Details_ (RFC 9457) a través de `FiltroProblemDetails`: `{ type, title, status,
detail?, instance?, errores? }`, con `type: 'about:blank'` y `content-type: application/problem+json`.
- `title` y `detail` en español claro, escritos para ser escuchados. Las rutas inexistentes
  responden "No existe la ruta GET /v1/…".
- `errores` es una lista de `{ campo, mensaje }`. `campo` es `cuerpo`, `consulta` o `ruta` cuando el
  problema es de la entrada completa.
- `instance` y `detail` no incluyen la consulta de la dirección.
- Un `409` que el sitio trata distinto lleva `motivo`, con `ConflictoConMotivo` (`src/comun/conflicto.ts`).
  Sus valores son parte del contrato: el sitio no compara textos.
- Los mensajes dicen qué pasó y qué hacer. No piden recargar la página: se perdería la práctica en
  curso, que vive en la memoria del navegador.
- El mensaje de un error 500 no va al cliente ni al registro, porque puede traer datos personales. El
  registro guarda la operación, el tipo, el código y la traza.

## Base de datos y migraciones

- Esquema en `prisma/schema.prisma`: 24 tablas y 22 enumeraciones. El diseño está en
  `../../docs/arquitectura/` (modelo relacional v2.2 y reglas del negocio); si cambia uno, cambia el
  otro.
- **Los `CHECK` y los índices únicos parciales no están en `schema.prisma`**: van en SQL dentro de la
  migración, porque Prisma no los expresa sin funciones en prueba. Para agregar uno:
  `pnpm db:migrar --name <cambio> --create-only`, escribirlo a mano y probarlo en `test/bd/`.
- **Nombre de un grupo** (`uq_grupo_tutor_nombre`): es único por tutor, sin distinguir mayúsculas,
  espacios de más ni la forma Unicode de una tilde. Decide el índice, no una búsqueda. Compara con la
  intercalación `pg_c_utf8` (PostgreSQL 17), para no depender de la de la base.
- Las enumeraciones van en mayúscula en el código y en minúscula en la base (`@map`).
- La migración `modelo_v21` se detiene si el borrador anterior tenía datos: no los borra.
- Todo cambio de esquema se hace con `pnpm db:migrar --name <cambio>` y se versiona la carpeta
  `prisma/migrations/`. Nunca editar una migración ya subida: se crea una nueva.
- El cliente se genera en `src/generated/prisma` (no versionado). Si faltan sus tipos:
  `pnpm exec prisma generate`.
- En CI y producción se usa `prisma migrate deploy`; el contenedor lo ejecuta al arrancar.
- **Los signos son una copia de `braille-core`** (ADR-0006 y ADR-0020). Se corrigen primero allá,
  luego en `src/carga-inicial/catalogo.ts`, y se ejecuta `pnpm db:cargar`. `braille-core.spec.ts`
  compara las dos: en local lee `../braille-frontend` (o `RUTA_BRAILLE_FRONTEND`).

## Pruebas

- Unitarias junto al código (`*.spec.ts`): la configuración, el catálogo de la carga inicial, el
  orden entre módulos, los contadores, la fecha, el código de la sesión de práctica y, en
  `identidad`, los textos de la autorización, los límites, las credenciales, los códigos, los
  seudónimos, el correo, la terminal y el comando del administrador.
- E2E en `test/`: la app completa con `app.inject` de Fastify y `PrismaService` reemplazado por un
  doble (no se usa Supertest ni una base real).
- Base de datos en `test/bd/`: una prueba por regla, aceptada o rechazada. Corren solo contra un
  PostgreSQL local, en `braille_pruebas`, que tiene el catálogo vacío. Cada caso se revierte; solo
  guardan filas las de concurrencia, cuyo orden fijan los bloqueos y no una espera fija
  (`sesiones.bd-spec.ts`).
- La API completa con base real (`acceso`, `entrada`, `recuperacion`, `usuarios`, `estudiantes`,
  `tutores-y-codigo`, `estudiantes-menores`, `grupos`, `estudiantes-del-grupo` y
  `sesion-guiada.bd-spec.ts`) usa
  `braille_pruebas_api`, con el catálogo cargado. Guarda filas: cada prueba crea sus personas.
  `pnpm test:bd` crea las tres bases si faltan y no borra nada.
- El comando del primer administrador (`primer-administrador.bd-spec.ts`) usa
  `braille_pruebas_comando`. Como solo funciona sin administradores, cada prueba pasa antes a
  tutores los que dejaron las anteriores.
- Nombres de las pruebas en español, describiendo el comportamiento.

## Convenciones de código

- Español en identificadores, comentarios, mensajes, documentación y commits; inglés solo donde lo
  exige NestJS, Prisma o una librería.
- ESM con `module: nodenext`: los imports relativos llevan extensión `.js`.
- TypeScript estricto con `noUncheckedIndexedAccess`; sin `any` (oxlint lo marca como error).
- No cambiar versiones mayores de dependencias salvo en un PR dedicado.

## Seguridad y privacidad

- `SesionesService.abrir` no comprueba la credencial ni bloquea la cuenta. Solo la llama
  `EntradaService`, que sí lo hace (ADR-0021, sección 6). La entrada con código (RF-30) debe cumplir
  lo mismo.
- **Entrada:** todo `401` cuenta como intento fallido, aunque la contraseña sea correcta. Si uno no
  contara, la falta de límite delataría la cuenta. Calcula siempre una sola huella:
  `HUELLA_DE_RELLENO` si no hay otra.
- **Límites** (`identidad/limites.service.ts`): en memoria, y la IP es la de la conexión. No activar
  `trustProxy` ni leer `X-Forwarded-For` sin el ADR de despliegue. `@Publica()` ya limita a 120 por
  minuto.
- Al construir `identidad` (ADR-0015):
  - Sesión guiada (RF-45), camino principal: el tutor abre la práctica de un estudiante de sus grupos o
    asignado a él, y el estudiante no usa credenciales. Probar que un tutor no pueda abrir la práctica
    de un estudiante ajeno.
  - Código de 6 dígitos (RF-30): lo genera el sistema cuando el tutor o el administrador crea la
    cuenta. Tras 3 intentos fallidos el acceso se bloquea 5 minutos (cifras por ajustar en pruebas).
  - Cuenta de un menor de 18 años: queda en registro previo hasta que el administrador registre la
    autorización del acudiente y después se active con su nombre y su edad (RF-27, RF-51).
  - Autoregistro (RF-38): solo para adultos. Si la edad declarada es menor de 18 años, no se crea la
    cuenta. La cuenta queda marcada como `autoregistro`.
  - Tutores y administradores: correo y contraseña (Argon2id). El tutor que se registra queda pendiente
    hasta que un administrador lo apruebe.
  - Sesión en cookie `httpOnly` y autorización por rol (estudiante, tutor y administrador). Sin CAPTCHA
    ni pruebas cognitivas (WCAG 3.3.8).
- Todo endpoint declara qué roles pueden usarlo. Solo son públicos la salud, entrar, salir, pedir y
  usar la recuperación de la contraseña, el autoregistro de adultos y el registro de tutor. Hoy
  faltan los dos registros.
- **Recuperación** (`recuperacion.service.ts`, `enlaces.service.ts`): `solicitar` no espera la
  búsqueda ni el envío, y las pruebas los esperan con `CorreoService.terminarEnvios()`. El enlace se
  comprueba antes de Argon2id y otra vez con la cuenta bloqueada. La duración la pone quien lo
  emite. Todo `410` cuenta como uso fallido. Quien le quite un rol a una cuenta bloquea antes su
  fila de `Usuario`: el cambio de contraseña cuenta con eso.
- **Correos:** solo por `CorreoService`. Si `disponible` es falso, responder `503` antes de contar o
  cambiar algo. El correo simulado va a la terminal, nunca al registro de Nest ni a producción. Lo
  que la respuesta no espera va por `enviarAparte`. Un enlace va solo en su línea, sin punto.
- **Crear cuentas** (`cuentas.service.ts`): `guardarCuenta` es la misma del comando del primer
  administrador. La respuesta nunca trae el enlace. En producción, el texto ficticio también
  responde `503`. El `409` sale de la restricción única del correo (`Usuario_correo_key`), no de una
  búsqueda: otro dato repetido sigue siendo `500`.
- **Crear estudiantes** (`grupos.service.ts`): `grupos` abre la transacción y crea el vínculo;
  `identidad` escribe la cuenta. Antes se bloquea la cuenta de quien crea, junto con la del tutor
  elegido. Quien tiene los roles de tutor y administrador actúa como administrador. Los textos de la
  autorización son dos, con versiones distintas: `AUTORIZACION_DATOS` (titular) y
  `AUTORIZACION_ACUDIENTE`.
- **Operar sobre un estudiante** (`grupos.service.ts`): toda operación que cambie sus vínculos, su
  código, su autorización o su estado empieza por `bloquearEstudiante`, dentro de la transacción.
  Bloquea las cuentas por `id` ascendente (`IdentidadService.bloquear`) y da el mismo `404` si el
  estudiante no existe o es ajeno. Si necesita otra cuenta, se bloquea en esa misma llamada, no
  después. El `403` va antes de consultar la base.
- **Estudiante propio** (`GruposService.esPropio`, RN-02): vínculo activo o membresía activa en un grupo
  del tutor. La lista (`propios`) sigue la misma regla. La sesión guiada la usa y el panel debe usarla. Quien
  la consulte para cambiar algo bloquea antes la cuenta del estudiante.
- **Retirar a un tutor** (`terminarVinculo`): si lo hace un administrador, el estudiante sale también de
  todos los grupos de ese tutor, en la misma transacción. En dos pasos, el tutor podría agregarlo a otro
  grupo entre uno y otro.
- **Menores de 18 años** (RN-05): `registrarMenor`, `registrarAutorizacion` y `activar`. Antes de la
  autorización la fila solo tiene el seudónimo, la marca de menor, el rol y el vínculo; ningún
  mensaje repite un dato rechazado. `registrarAutorizacion` bloquea también a quien la registra. La
  fecha de la firma se compara con el día en Bogotá (`diaEnBogota`), nunca con el del servidor.
  Falta renovar una autorización vencida (RN-14). En producción no vale una cuya versión empiece por
  `VERSION_FICTICIA`: la de todo texto ficticio empieza así.
- **Grupos de un tutor** (`grupos-de-tutor.service.ts`): toda operación filtra por el dueño en la misma
  sentencia o antes de tocar al estudiante, y el `404` de un grupo ajeno va antes que el `409` del nombre.
  Quien es tutor y administrador usa solo los suyos.
- **Membresías:** agregar y quitar bloquean la cuenta del estudiante, no la fila del grupo. Orden: cuentas,
  filas de `Grupo` si algún día hace falta, y al final miembros, vínculos y preferencias. Se sale de un
  grupo solo con `sacarDeGrupos`, que limpia también el grupo principal. Quitar no usa `esPropio`: repetirlo
  responde `204` aunque el estudiante ya sea ajeno o esté suprimido.
- **Sesión guiada** (`progreso/sesiones-practica.service.ts`): todo cambio bloquea antes la cuenta del
  estudiante y la de quien la abrió, y comprueba `puedeSeguir` otra vez, porque esa persona pudo perder al
  estudiante o el rol con la práctica abierta. Cerrar es la excepción: puede quien la abrió, si `@Roles` lo deja
  pasar. `finDe` decide si terminó: tras una hora sin actividad, ya terminó aunque `fecha_fin` esté vacía. No
  mirar solo esa columna. La anterior se cierra antes de guardar la nueva, por `uq_sesion_abierta`.
- **La finalidad de una práctica decide el rol** de quien es tutor y administrador: la ordinaria exige ser tutor
  y tener al estudiante; la de prueba, ser administrador y usar una cuenta de prueba. `exigirElRolDe` lo
  comprueba al abrir, antes de consultar la base. Después lo hace `puedeSeguir`, porque `@Roles` admite los dos.
  Solo conoce esas dos finalidades: revisarla al agregar las autónomas (RF-30) y las de investigación.
- **Desconexiones de una práctica:** llega el total de la sesión y queda el mayor. No es actividad: lleva
  `@SinActividad()` y no cambia `ultima_actividad_en`. Se aceptan con la práctica terminada.
- **Intentos** (`progreso/intentos.service.ts`): el reenvío se compara antes de juzgar nada. El fin se decide con
  el momento de la respuesta, no con el de llegada: `finDe` no sirve para eso. Un fin estimado avanza sin pasar
  del inicio de la siguiente práctica, y `ultima_actividad_en` nunca queda después de la hora del servidor.
- **Progreso** (`progreso/avance.ts`): los aciertos se calculan siempre desde `Intento`, no sumando sobre lo guardado,
  para que valgan los antiguos y los que llegan tarde. Una fase aprobada no cambia más. Todo lo que lo escriba
  bloquea antes la cuenta del estudiante.
- **Ajustes de una práctica:** el tiempo de cierre va a la sesión y al perfil en la misma transacción, con
  `IdentidadService.cambiarTiempoDeCierre`. El modo de narración nunca cambia el perfil.
- **Listas de estudiantes y `GET /v1/grupos/{id}`**: todas sus consultas van en una transacción
  `RepeatableRead`, y lo que se pida a `identidad` recibe ese mismo cliente. Si no, quien acaba de
  perder a un estudiante podría recibir el nombre de un menor recién activado. `GET` de una práctica, igual.
- **Seudónimo del menor** (`identidad/seudonimo.ts`): sale al azar. El orden de los bloqueos es
  primero las cuentas, con `IdentidadService.bloquear`, y después
  `pg_advisory_xact_lock(BLOQUEO_DE_SEUDONIMOS)`, una sola clave para todos. Una palabra nueva no
  puede ofender, ser un nombre de persona ni hablar de la vista.
- **Cuenta de prueba** (RN-44): no lleva autorización, código ni tutor, y es la única cuenta activa
  que se crea en producción con el texto ficticio. `guardarCuenta` siempre guarda una autorización:
  no la usa.
- **Código del estudiante** (`identidad/codigos.service.ts`, ADR-0024): la base guarda solo la
  huella HMAC, y el texto va únicamente en la respuesta que lo crea. La unicidad la decide
  `uq_usuario_codigo_acceso`: todo lo que guarde un código va dentro de `conCodigoNuevo`, que repite
  la transacción completa con otro. El índice no rechaza el que la cuenta ya tenía: para eso está
  `CodigoSinCambio`.
- **Contraseñas** (`identidad/credenciales.ts`): `faltasDeContrasena` dice todo lo que falta y solo
  se usa al crearlas, nunca al entrar. Regla decidida por Bryan Vera: de 8 a 128 caracteres, una
  mayúscula y un símbolo. `crearHuella` y `coincide` normalizan el texto (NFC): no llamar a
  `@node-rs/argon2` en otro lugar.
- El correo se guarda y se busca con `normalizarCorreo`.
- **Primer administrador:** solo con el comando, que no recibe datos como argumentos. Se niega en
  producción mientras `autorizacion-datos.ts` tenga el texto ficticio. Al cambiar el texto, cambiar
  también la versión.
- Las cuentas de autoregistro no entran en la exportación de la investigación (RF-25).
- No registrar datos personales en los logs.
- Secretos solo en `.env` (no versionado), Railway y GitHub; `.env.example` sin valores reales.

## Entorno del equipo

- Windows con PowerShell, Node.js 22.13+, pnpm 10.28 (corepack) y Docker Desktop. Finales de línea
  LF (`.gitattributes`).
- El PostgreSQL de Docker usa el puerto **5467** del equipo, porque el 5432 lo ocupa otro
  PostgreSQL. Dentro de Docker y en el CI sigue siendo 5432. Solo se abre en `127.0.0.1`, y así va en
  `DATABASE_URL`: con `localhost`, `prisma migrate deploy` tardó unos 5 s más en el equipo Windows donde se
  midió. La causa probable, sin aislar, es que ahí `localhost` se resuelve primero como `::1`.
- Si Prisma se conecta a `localhost:5432`, el `.env` está desactualizado o hay una variable de
  entorno `DATABASE_URL` del sistema que tiene prioridad sobre el `.env`.

## Git

Fuente de verdad: `../../docs/metodologia/flujo-de-trabajo.md` (espacio de trabajo).

- Git Flow: `main` (versiones usadas con usuarios, etiquetadas `vX.Y.Z`) y `develop` (integración).
  Cada RF va en `feature/RF-xx-descripcion` desde `develop`; las tareas sin RF, en `chore/`, `docs/`,
  `ci/` o `fix/`. `release/X.Y.Z` y `hotfix/X.Y.Z` se integran en `main` y en `develop`.
- _Conventional Commits_ en español: `tipo(alcance): descripción en minúscula (RF-xx)`. Los tipos y
  alcances válidos están en `.github/workflows/pr-title.yml`.
- Todo cambio entra por PR a `develop` con el CI en verde y se integra con squash merge: el título
  del PR queda como commit. La aprobación del otro integrante es opcional.
- No incluir enlaces de sesión en commits ni en PRs.
