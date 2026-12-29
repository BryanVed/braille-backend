# braille-backend

API del proyecto **Solución basada en tecnología para promover la lectoescritura del sistema
Braille** (proyecto de grado, Ingeniería de Sistemas, UFPS). Guarda usuarios, contenidos y el
progreso de los estudiantes. El aplicativo web y el firmware viven en el repositorio
`braille-frontend`.

El ciclo de práctica (acorde → evaluación → retroalimentación) **no pasa por aquí**: ocurre en el
navegador. Esta API recibe el progreso ya registrado, por eso el frontend sigue funcionando sin red.

## Stack

| Capa          | Tecnología                                                                      |
| ------------- | ------------------------------------------------------------------------------- |
| Framework     | NestJS 12 (ESM) con adaptador Fastify                                           |
| Base de datos | PostgreSQL 17 con Prisma 7 (adaptador `pg`)                                     |
| Validación    | Zod (configuración y entradas, con la opción `schema` de NestJS)                |
| Contraseñas   | Argon2id con `@node-rs/argon2`                                                  |
| Contrato      | OpenAPI generado desde el código: `/docs` (interfaz) y `openapi.json` (archivo) |
| Errores       | RFC 9457 _Problem Details_, con mensajes en español claro                       |
| Pruebas       | Vitest (unitarias, e2e sobre Fastify y reglas de PostgreSQL)                    |
| Calidad       | oxlint, Prettier, TypeScript estricto                                           |
| Despliegue    | Docker + Railway                                                                |

## Estructura

```text
braille-backend/
├─ src/
│  ├─ main.ts                 Arranque (Fastify en 0.0.0.0, puerto de PORT)
│  ├─ configurar-app.ts       Prefijo /v1, CORS, errores, validación y OpenAPI (común a todo)
│  ├─ app.module.ts           Monolito modular: un módulo por dominio
│  ├─ config/                 Variables de entorno validadas con Zod
│  ├─ prisma/                 PrismaService (cliente compartido)
│  ├─ comun/                  Errores Problem Details, validación de entradas, acceso y límites
│  ├─ identidad/              Entrada, recuperación, cuentas, sesiones, roles, límites y primer administrador
│  ├─ contenidos/             Metodología predeterminada
│  ├─ grupos/                 Estudiantes y grupos de cada tutor
│  ├─ progreso/               Sesiones de práctica y sus intentos
│  ├─ carga-inicial/          Roles, metodología por series, módulos y signos
│  ├─ cargar-datos.ts         Comando de la carga inicial
│  ├─ salud/                  GET /v1/salud
│  └─ exportar-openapi.ts     Genera openapi.json
├─ prisma/                    Modelo relacional v2.2: schema.prisma y migraciones
├─ test/                      Pruebas e2e y, en `bd/`, reglas de la base de datos
├─ openapi.json               Contrato que consume el frontend
├─ Dockerfile, docker-compose.yml
└─ .github/workflows/ci.yml
```

## Primera vez (Windows)

1. Node.js 22 LTS, `corepack enable` (PowerShell como administrador) y Docker Desktop.
2. Copiar `.env.example` como `.env`.
3. `pnpm install` (también genera el cliente de Prisma).
4. `docker compose up -d db` levanta PostgreSQL.
5. `pnpm db:desplegar` aplica las migraciones de `prisma/migrations`.
6. `pnpm db:cargar` carga los roles, la metodología, los módulos y los signos.
7. `pnpm administrador:crear` crea el primer administrador (ver la sección siguiente).
8. `pnpm start:dev` y abrir http://localhost:3000/v1/salud y http://localhost:3000/docs.

## Primer administrador

`pnpm administrador:crear` crea la cuenta (RF-56, ADR-0021). Pide el nombre, el correo, la contraseña dos
veces y la aceptación de la autorización de datos.

- **Dónde:** en una terminal, después de `pnpm db:desplegar` y `pnpm db:cargar`. En el contenedor es
  `node dist/identidad/crear-administrador.js`, también dentro de una terminal.
- **Contraseña:** de 8 a 128 caracteres, con al menos una mayúscula y un símbolo. La Ñ y las letras con
  tilde son letras, y el espacio no es un símbolo. No se ve al escribirla. No la pase como argumento:
  quedaría en el historial.
- **Una sola vez:** si ya hay un administrador, se detiene y no cambia nada.
- **Producción:** con `NODE_ENV=production` se niega mientras el texto de la autorización sea el ficticio
  de `src/identidad/autorizacion-datos.ts`. El equipo debe entregar el definitivo, con su versión.
- **Límite aceptado en la versión de prueba:** en producción, si el único administrador olvida su
  contraseña, no hay forma de recuperarla hasta que exista el servicio de correo. Guárdela en un gestor de
  contraseñas.

## Entrada y límites

`POST /v1/sesion-acceso` recibe `correo` y `contrasena`, y pone la sesión en una cookie (RF-56, ADR-0021).
Es para tutores y administradores.

| Qué se cuenta                                    | Límite           |
| ------------------------------------------------ | ---------------- |
| Entradas fallidas por correo e IP                | 5 en 15 minutos  |
| Entradas fallidas por correo, desde cualquier IP | 20 en 1 hora     |
| Entradas fallidas por IP                         | 50 en 15 minutos |
| Solicitudes de recuperación por correo           | 3 en 1 hora      |
| Solicitudes de recuperación por IP               | 20 en 1 hora     |
| Usos fallidos de enlaces por IP                  | 20 en 1 hora     |
| Peticiones a cada operación pública, por IP      | 120 por minuto   |

- Al pasarse, responde `429` con `Retry-After`. El plazo corre desde la primera vez y no se alarga.
- Los contadores viven en la memoria: se reinician con la API, y cada copia de la API tendría los suyos.
- La IP es la de la conexión. **Detrás de un proxy sería la misma para todas las personas**, y los fallos de
  una bloquearían a las demás. La API no cree en `X-Forwarded-For` ni en `X-Real-IP`. No la publiquen hasta
  que el ADR de despliegue diga de dónde sale la IP.

## Recuperar la contraseña

`POST /v1/recuperacion-contrasena` recibe `correo` y envía un enlace que sirve una vez, durante 1 hora.
`POST /v1/recuperacion-contrasena/cambio` recibe `token` y `contrasena`, y cambia la contraseña (RF-56).

- **Todavía no hay servicio de correo.** Fuera de producción, el correo se ve en la terminal de la API. Con
  `NODE_ENV=production`, también en el contenedor, la solicitud responde `503`.
- El enlace usa el **primer** origen de `ORIGENES_WEB` y la página `/crear-contrasena`, que el sitio todavía
  no tiene. El enlace va solo en su línea, sin punto. El token es lo que va después de `#`.

## Crear cuentas de tutores y administradores

`POST /v1/usuarios` crea la cuenta (RF-56). Solo la usa un administrador con la sesión abierta. Recibe:

- `nombre` y `correo` de la persona.
- `rol`: `TUTOR` o `ADMINISTRADOR`.
- `autorizacion`: `confirmada`, que debe ser `true`, y `version`, la vigente en
  `src/identidad/autorizacion-datos.ts`. **El sistema no guarda la prueba:** el equipo debe conservar el
  formato firmado.

La cuenta queda activa y sin contraseña. La persona la crea con un enlace de 24 horas que recibe en su
correo. La respuesta no trae el enlace. Si se vence o el correo no llega, se pide otro con la recuperación.

Con `NODE_ENV=production` responde `503` mientras no haya servicio de correo o el texto de la autorización
sea ficticio.

## Crear estudiantes

`POST /v1/estudiantes` crea la cuenta de un estudiante de 18 años o más (RF-27). La usan los tutores y los
administradores. Recibe `nombre` (o seudónimo), `edad` y `autorizacion`, igual que en la sección anterior.

- La respuesta trae el **código de acceso**, de seis cifras. No se puede volver a consultar: la base guarda
  solo su huella (ADR-0024). Todavía no sirve para entrar.
- Si la crea un tutor, el estudiante queda vinculado con él. Un administrador puede elegir el
  tutor con `tutorId`, o dejarla sin ninguno.
- Si la red falla y se repite la petición, quedan dos cuentas.
- Con `NODE_ENV=production` responde `503` mientras el texto de la autorización sea ficticio.

`GET /v1/estudiantes` lista los estudiantes del tutor. Un administrador los ve todos.

## Tutores, código nuevo y cuenta de prueba

| Operación                                       | Quién                              | Qué hace                                              |
| ----------------------------------------------- | ---------------------------------- | ----------------------------------------------------- |
| `GET /v1/tutores`                               | Administrador                      | Lista los tutores que se pueden asignar               |
| `POST /v1/estudiantes/{id}/tutores`             | Administrador                      | Asigna el `tutorId`. Los demás tutores siguen         |
| `DELETE /v1/estudiantes/{id}/tutores/{tutorId}` | Ese mismo tutor o un administrador | Termina el vínculo. No borra nada                     |
| `POST /v1/estudiantes/{id}/codigo`              | Un tutor suyo o un administrador   | Da un código nuevo y cierra las sesiones del anterior |
| `POST /v1/estudiantes/cuentas-de-prueba`        | Administrador                      | Crea una cuenta ficticia, con solo un `nombre`        |

- Un tutor recibe el mismo `404` si el estudiante no existe o no es suyo.
- La cuenta de prueba no lleva tutor ni código, y se puede crear en producción con el texto ficticio.

## Grupos

Un tutor crea sus grupos y agrega a sus estudiantes (RF-31).

| Operación                                           | Qué recibe     | Qué hace                                                  |
| --------------------------------------------------- | -------------- | --------------------------------------------------------- |
| `POST /v1/grupos`                                   | `nombre`       | Crea un grupo vacío, con la metodología predeterminada    |
| `GET /v1/grupos`                                    | —              | Lista los grupos de quien la pide                         |
| `PATCH /v1/grupos/{id}`                             | `nombre`       | Cambia el nombre. Con un grupo de otro tutor, da un `404` |
| `GET /v1/grupos/{id}`                               | —              | Muestra el grupo, con el nombre de cada estudiante        |
| `POST /v1/grupos/{id}/estudiantes`                  | `estudianteId` | Agrega a un estudiante propio. Si ya está, no cambia nada |
| `DELETE /v1/grupos/{id}/estudiantes/{estudianteId}` | —              | Lo quita solo de ese grupo. Repetirlo no cambia nada      |

- **Estudiante propio:** tiene un vínculo activo con el tutor o está en un grupo suyo. Son dos relaciones
  distintas: el tutor termina cada una por separado. Sin ninguna, deja de verlo, y solo un administrador
  se lo puede asignar otra vez.
- Un administrador no usa los grupos. Los ve en `GET /v1/estudiantes`. Cuando termina el vínculo de un
  tutor, el estudiante sale también de todos los grupos de ese tutor.
- Un registro previo se agrega después de activar la cuenta.
- Un tutor no tiene dos grupos con el mismo nombre: responde `409`. No distingue
  las mayúsculas ni los espacios de más; las tildes sí.
- La migración `nombre_de_grupo_unico` exige PostgreSQL 17 o posterior.
- Crear un grupo exige la carga inicial (`pnpm db:cargar`), que trae la metodología.

## Sesión guiada

Un tutor abre la práctica de un estudiante suyo, sin las credenciales del estudiante (RF-45, RF-39a). Un
administrador abre sesiones de prueba, solo con una cuenta de prueba.

| Operación                                       | Qué recibe                                                                                                      | Qué hace                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `POST /v1/sesiones-practica`                    | `id`, `estudianteId` y `modoNarracion`. A veces, `finalidad`, `grupoId`, `tutorAcompananteId` y `cerrarAbierta` | Abre la práctica y da su código         |
| `GET /v1/sesiones-practica/{id}`                | —                                                                                                               | La muestra, para seguir tras recargar   |
| `POST /v1/sesiones-practica/{id}/actividad`     | —                                                                                                               | Informa que hubo uso, cada 5 minutos    |
| `POST /v1/sesiones-practica/{id}/cierre`        | —                                                                                                               | La cierra. Repetirlo no cambia nada     |
| `POST /v1/sesiones-practica/{id}/desconexiones` | `total`                                                                                                         | Anota las desconexiones del dispositivo |
| `PATCH /v1/sesiones-practica/{id}`              | `tiempoCierreS`, `modoNarracion` o los dos                                                                      | Ajusta la práctica abierta              |

- **El `id` lo genera el sitio.** Repetir la petición por una falla de red responde `200` con la misma sesión.
- **Dos `409` se resuelven con otra respuesta** y llevan `motivo`. Con `ELEGIR_GRUPO`, se envía `grupoId`. Con
  `PRACTICA_ABIERTA`, se confirma con `cerrarAbierta`.
- **Una sola práctica abierta por estudiante.** Si la abierta es de la misma persona, se reemplaza sin preguntar.
- **Una hora sin actividad termina la práctica,** también para quien la abrió. El fin es la última actividad y
  queda marcado como estimado.
- **Si el tutor pierde al estudiante,** solo puede cerrar la práctica. Lo demás responde `404`. Es igual para
  quien era tutor y administrador y pierde el rol con el que la abrió.
- El cierre cuenta como actividad de la sesión de acceso: el reintento automático del sitio debe tener un límite.
- **Sesión de prueba:** lleva `finalidad` en `PRUEBA`, sin grupo. Puede decir quién acompaña con
  `tutorAcompananteId`. Quien es tutor y administrador actúa según la finalidad.
- **Desconexiones:** el sitio envía el total de la sesión y queda el mayor. Con la misma sesión en dos pestañas,
  los totales no se suman. El aviso no extiende la sesión de acceso y vale también si la práctica ya terminó.
- **Ajustes:** el tiempo de cierre queda también en el perfil del estudiante. El modo de narración cambia solo en
  esa sesión.

## Intentos

`POST /v1/sesiones-practica/{id}/intentos` guarda una respuesta que el sitio ya evaluó (RF-23). Recibe una por
petición. Solo la usa quien abrió la práctica. Cada actividad lleva solo sus datos: ver `DatosDelIntento` en
`openapi.json`.

| Respuesta                       | Qué significa                                      | Qué hace el sitio                            |
| ------------------------------- | -------------------------------------------------- | -------------------------------------------- |
| `201` o `200`                   | Quedó guardado, o ya lo estaba                     | Lo quita de su cola                          |
| `400`, `422` o `409` sin motivo | Está mal formado, no coincide o su `id` ya se usó  | Lo descarta y sigue con los demás            |
| `409` con `PRACTICA_TERMINADA`  | Se respondió después del fin de la práctica        | Avisa a la persona. No lo reenvía            |
| `401`                           | La sesión de acceso venció                         | Lo conserva: vale al entrar la misma persona |
| `404`                           | La práctica ya no está disponible para esa persona | Avisa y no insiste                           |

- **Una sola cola, en orden.** Si la respuesta del minuto 70 llega antes que la del 40, puede parecer que pasó una
  hora sin uso, y se pierde.
- **La hora es la del servidor:** `desdeInicioMs` se mide desde el inicio de la práctica, a partir de
  `transcurridoMs`. No se usa el reloj del computador.
- **Una respuesta que llega tarde vale** si ocurrió antes del fin, con un minuto de margen. Si el fin es estimado,
  avanza hasta ella, pero nunca pasa del inicio de la siguiente práctica del estudiante. El fin que puso una
  persona no se mueve.
- **La API comprueba lo que recibe:** que el módulo tenga ese signo, que los puntos sean los del catálogo y que el
  resultado corresponda a la respuesta.
- **El tiempo de cierre** del primer intento en formación queda en la sesión, si faltaba. No cambia el perfil.
- **Reconocer un signo** exige haberlo presentado antes, con cuatro letras presentadas como mínimo (RF-48).
- **Límite aceptado:** si se cierra una práctica que ya llevaba una hora sin actividad, el fin queda como estimado
  y no se guarda a qué hora se pidió el cierre.

## Presentaciones y avance

`POST /v1/sesiones-practica/{id}/presentaciones` anota que un signo se presentó (RF-48). Recibe `moduloId`, `signo`
y `desdeInicioMs`, y responde `204`. No crea un intento. Presentar otra vez el signo cuenta como actividad, sin cambiar
el avance. Reenviar el mismo aviso no cambia nada. Los errores son los de los intentos.

- **Va en la misma cola que los intentos, antes de ellos.** Si un reconocimiento llega antes que la presentación de
  sus signos, responde `422` y se pierde.
- **`avance`** llega al abrir la práctica y al consultarla: por cada módulo de la metodología, en orden, sus signos
  con `presentado` y `acertado`, y si está completa la lectura y aprobado el módulo. No cambia con cada respuesta:
  el sitio lo actualiza mientras practica.
- **La lectura** se completa al presentar todos los signos del módulo. **La escritura,** con un acierto en cada uno.
  El módulo queda aprobado cuando se cumplen las dos. El módulo 0 se aprueba solo con el dictado de sus seis puntos.
- **Un módulo aprobado no vuelve atrás,** aunque después haya errores.
- **Los aciertos salen de los intentos guardados.** Por eso cuentan también los anteriores a esta función.
- El progreso es del estudiante: no depende del tutor ni del grupo.

## Estudiantes menores de 18 años

La cuenta pasa por tres pasos (RF-27, RF-51). Antes de la autorización del acudiente, la base no guarda
ningún dato del menor.

| Paso | Operación                                          | Quién                            | Recibe                                |
| ---- | -------------------------------------------------- | -------------------------------- | ------------------------------------- |
| 1    | `POST /v1/estudiantes/registros-previos`           | Tutor o administrador            | Nada, o `tutorId` si es administrador |
| 2    | `POST /v1/estudiantes/{id}/autorizacion-acudiente` | Administrador                    | `confirmada`, `version`, `fechaFirma` |
| 3    | `POST /v1/estudiantes/{id}/activacion`             | Un tutor suyo o un administrador | `nombre` y `edad`, de 1 a 17          |

- El paso 1 responde con un seudónimo, como «Colibrí 4827», que se anota en el formato del acudiente. Sale al
  azar. Se puede hacer en producción con el texto ficticio.
- El paso 2 no recibe ningún dato del acudiente. `fechaFirma` va desde el 1 de enero de 2026 hasta hoy, según
  el día en Colombia. En producción responde `503` mientras el texto del acudiente sea ficticio.
- El paso 3 reemplaza el seudónimo por el nombre y responde con el **código de acceso**, que no se puede volver
  a consultar.
- **Seudónimos repetidos:** dos registros previos abiertos nunca comparten el suyo. Al activar una cuenta, el
  seudónimo queda libre: otro registro podría recibirlo y coincidir con un formato firmado antiguo.
- **Autorización con el texto ficticio:** en producción no permite activar la cuenta, aunque se haya
  registrado antes en desarrollo.
- **Autorización vencida:** la renovación todavía no existe. Un registro previo con una autorización vencida y
  sin retirar no se puede activar ni volver a autorizar. Hoy ninguna operación pone una fecha de vencimiento.

## Secreto de los códigos

`SECRETO_CODIGOS` es la clave con la que se calcula la huella de los códigos de acceso (ADR-0024).

- **Producción:** es obligatorio y tiene 32 caracteres como mínimo. Se genera uno al azar, por ejemplo con
  `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`, y se guarda solo en
  Railway.
- **Desarrollo y pruebas:** si falta, se usa un valor público que no protege nada. Es el mismo de
  `docker-compose.yml`. **No lo usen en producción:** la API no lo rechaza.
- **Si se pierde o se cambia,** ningún código anterior sirve y hay que generarlos todos otra vez. Si se
  filtra junto con la base de datos, también.

## Comandos

| Comando                          | Qué hace                                                          |
| -------------------------------- | ----------------------------------------------------------------- |
| `pnpm start:dev`                 | API con recarga automática                                        |
| `pnpm test` / `pnpm test:e2e`    | Pruebas unitarias / de extremo a extremo (sin base de datos real) |
| `pnpm test:bd`                   | Pruebas con PostgreSQL local, en tres bases aparte                |
| `pnpm lint` / `pnpm typecheck`   | oxlint / TypeScript                                               |
| `pnpm db:migrar --name <nombre>` | Crea y aplica una migración en desarrollo                         |
| `pnpm db:desplegar`              | Aplica migraciones pendientes (CI y producción)                   |
| `pnpm db:cargar`                 | Carga los datos iniciales; se puede repetir                       |
| `pnpm administrador:crear`       | Crea el primer administrador                                      |
| `pnpm openapi:exportar`          | Regenera `openapi.json`                                           |
| `pnpm build` / `pnpm start:prod` | Compila / ejecuta la versión compilada                            |

## Contrato con el frontend

- `openapi.json` es la fuente de verdad de la API. Después de cambiar un endpoint, ejecuten
  `pnpm openapi:exportar` y suban el archivo en el mismo PR: el CI falla si quedó desactualizado.
- El frontend generará sus tipos desde ese archivo; así, un cambio que lo rompa aparece como error de
  compilación allá y no en producción. La herramienta todavía no está elegida.
- Un cambio incompatible (quitar un campo, cambiar su significado) va en una nueva versión de la
  ruta (`/v2/...`), no sobre `/v1`.

## Convenciones

- **Módulos por dominio:** `identidad`, `contenidos`, `grupos`, `progreso` y `reportes`. Cada uno usa
  solo los anteriores, por su servicio público, y ninguno toca las tablas de otro. Lo comprueba
  `src/arquitectura.spec.ts`.
- **Errores:** siempre Problem Details. Los mensajes se escriben pensando en que un lector de
  pantalla los leerá tal cual.
- **Sincronización idempotente:** el `id` de cada intento lo genera el cliente (UUID). Reenviar un intento
  después de perder la red no lo duplica ni lo cambia.
- **Privacidad:** datos mínimos (sin documento de identidad), seudónimos en los reportes de
  investigación y consentimiento informado (Ley 1581 de 2012).
- Ramas cortas, _Conventional Commits_ y PR con el CI en verde. La revisión del otro integrante es opcional.

## Despliegue en Railway

1. Crear un servicio desde este repositorio (Railway detecta el `Dockerfile`) y un servicio
   PostgreSQL.
2. Variables: `DATABASE_URL` (referencia a la base de Railway), `ORIGENES_WEB` con la URL del
   frontend y `SECRETO_CODIGOS` (ver «Secreto de los códigos»). `PORT` la asigna Railway.
   El sitio y la API deben usar HTTPS y compartir el mismo sitio raíz (por ejemplo, `ejemplo.co` y
   `api.ejemplo.co`): si no, el navegador no envía la cookie de sesión (ADR-0021).
3. Antes de publicar, resolver de dónde sale la IP de cada persona (ver «Entrada y límites»).
4. Activar _Wait for CI_ para que solo se despliegue un commit con el CI en verde.
5. Al arrancar, el contenedor aplica las migraciones pendientes, carga los datos iniciales e inicia la API.

## Próximos pasos

- [x] Migración del modelo relacional v2.2.
- [x] Módulo `identidad`: sesiones de acceso y control por rol (RF-29).
- [x] Contraseñas y comando del primer administrador (RF-56).
- [x] Entrada con correo y contraseña, y límites de intentos (RF-56, RNF-06).
- [x] Recuperación de la contraseña con un enlace de un solo uso (RF-56), sin servicio de correo real.
- [x] Creación de tutores y administradores por un administrador (RF-56).
- [ ] Módulo `identidad`: servicio de correo, registro del tutor (RF-43), código del estudiante (RF-30) y autoregistro de adultos (RF-38).
- [ ] Módulo `contenidos`: módulos por series (RF-08).
- [x] Módulo `grupos`: crear estudiantes adultos y listarlos (RF-27).
- [x] Módulo `grupos`: asignar tutores, generar un código nuevo y crear cuentas de prueba (RF-27).
- [x] Módulo `grupos`: estudiantes menores de edad, con la autorización del acudiente (RF-27, RF-51).
- [x] Módulo `grupos`: grupos y sus estudiantes (RF-31).
- [ ] Módulo `grupos`: metodología y módulos asignados (RF-32a, RF-32b).
- [x] Módulo `progreso`: sesión guiada ordinaria (RF-45, RF-39a).
- [x] Módulo `progreso`: sesiones de prueba, desconexiones y ajustes durante la práctica (RF-39a).
- [x] Módulo `progreso`: intentos con reenvío seguro (RF-23).
- [x] Módulo `progreso`: signos presentados, progreso y avance (RF-48, RF-44).
- [ ] Módulo `progreso`: repeticiones (RF-39b) y metas (RF-42).
- [ ] Módulo `reportes`: panel del tutor (RF-33) y exportaciones (RF-25, RF-28).
