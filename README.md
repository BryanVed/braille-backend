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
│  ├─ comun/                  Errores Problem Details, validación de entradas y acceso
│  ├─ identidad/              Sesiones de acceso y control por rol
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
7. `pnpm start:dev` y abrir http://localhost:3000/v1/salud y http://localhost:3000/docs.

## Comandos

| Comando                          | Qué hace                                                          |
| -------------------------------- | ----------------------------------------------------------------- |
| `pnpm start:dev`                 | API con recarga automática                                        |
| `pnpm test` / `pnpm test:e2e`    | Pruebas unitarias / de extremo a extremo (sin base de datos real) |
| `pnpm test:bd`                   | Pruebas con PostgreSQL local, en dos bases aparte                 |
| `pnpm lint` / `pnpm typecheck`   | oxlint / TypeScript                                               |
| `pnpm db:migrar --name <nombre>` | Crea y aplica una migración en desarrollo                         |
| `pnpm db:desplegar`              | Aplica migraciones pendientes (CI y producción)                   |
| `pnpm db:cargar`                 | Carga los datos iniciales; se puede repetir                       |
| `pnpm openapi:exportar`          | Regenera `openapi.json`                                           |
| `pnpm build` / `pnpm start:prod` | Compila / ejecuta la versión compilada                            |

## Contrato con el frontend

- `openapi.json` es la fuente de verdad de la API. Después de cambiar un endpoint, ejecuten
  `pnpm openapi:exportar` y suban el archivo en el mismo PR: el CI falla si quedó desactualizado.
- El frontend genera sus tipos desde ese archivo con `openapi-typescript`; así, un cambio que rompa
  al frontend aparece como error de compilación allá y no en producción.
- Un cambio incompatible (quitar un campo, cambiar su significado) va en una nueva versión de la
  ruta (`/v2/...`), no sobre `/v1`.

## Convenciones

- **Módulos por dominio:** `identidad`, `contenidos`, `grupos`, `progreso` y `reportes`. Cada uno usa
  solo los anteriores, por su servicio público, y ninguno toca las tablas de otro. Lo comprueba
  `src/arquitectura.spec.ts`.
- **Errores:** siempre Problem Details. Los mensajes se escriben pensando en que un lector de
  pantalla los leerá tal cual.
- **Sincronización idempotente:** el `id` de cada intento lo genera el cliente (UUID) y la API hace
  _upsert_; reenviar un intento después de perder la red no lo duplica.
- **Privacidad:** datos mínimos (sin documento de identidad), seudónimos en los reportes de
  investigación y consentimiento informado (Ley 1581 de 2012).
- Ramas cortas, _Conventional Commits_ y PR revisado por el otro integrante, con el CI en verde.

## Despliegue en Railway

1. Crear un servicio desde este repositorio (Railway detecta el `Dockerfile`) y un servicio
   PostgreSQL.
2. Variables: `DATABASE_URL` (referencia a la base de Railway) y `ORIGENES_WEB` con la URL del
   frontend. `PORT` la asigna Railway.
   El sitio y la API deben usar HTTPS y compartir el mismo sitio raíz (por ejemplo, `ejemplo.co` y
   `api.ejemplo.co`): si no, el navegador no envía la cookie de sesión (ADR-0021).
3. Activar _Wait for CI_ para que solo se despliegue un commit con el CI en verde.
4. Al arrancar, el contenedor aplica las migraciones pendientes, carga los datos iniciales e inicia la API.

## Próximos pasos

- [x] Migración del modelo relacional v2.2.
- [x] Módulo `identidad`: sesiones de acceso y control por rol (RF-29).
- [ ] Módulo `identidad`: entrada, recuperación y creación de tutores (RF-56), registro del tutor
      (RF-43), código del estudiante (RF-30) y autoregistro de adultos (RF-38).
- [ ] Módulo `contenidos`: módulos por series (RF-08).
- [ ] Módulo `grupos`: cuentas de estudiantes (RF-27), grupos (RF-31), metodología y módulos asignados
      (RF-32a, RF-32b).
- [ ] Módulo `progreso`: intentos con reenvío seguro (RF-23), sesiones de práctica (RF-39a, RF-39b) y
      metas (RF-42).
- [ ] Módulo `reportes`: panel del tutor (RF-33) y exportaciones (RF-25, RF-28).
