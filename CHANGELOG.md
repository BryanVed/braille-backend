# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y versionado semántico.
Cada `release/*` mueve lo de "Sin publicar" a su versión.

## [Sin publicar]

### Agregado

- `POST /v1/sesiones-practica/{id}/presentaciones`: anota que un signo se presentó, sin calificarlo ni crear un intento (RF-48, RN-32). Queda la fecha más antigua. Cuenta como uso de la práctica, con las reglas de los intentos, también al presentarlo otra vez; reenviar el mismo aviso no.
- Progreso por módulo (RF-48, RF-44, RN-31, RN-35): la lectura se completa al presentar todos los signos y la escritura, con un acierto en cada uno. El módulo 0 se aprueba solo con el dictado de sus puntos. Un módulo aprobado no vuelve atrás. Cuentan los intentos guardados antes de esta versión.
- Campo `avance` al abrir y al consultar una práctica: el estado de cada módulo de la metodología y de sus signos.
- Los intentos de reconocimiento exigen que el signo esperado y el elegido se hayan presentado, con cuatro letras presentadas como mínimo (RN-33). Si no, responden `422`.
- `POST /v1/sesiones-practica/{id}/intentos`: guarda cada respuesta que el sitio ya evaluó, una por petición (RF-23, RN-54). Admite escritura y reconocimiento de signos, e identificación y dictado de puntos. Reenviar la misma responde `200` y no la duplica; el mismo `id` con otros datos responde `409`. Solo la usa quien abrió la práctica.
- La API comprueba que el módulo tenga el signo, que sus puntos sean los del catálogo y que el resultado corresponda a la respuesta (RN-53, ADR-0006). Si algo no coincide, responde `422` con el dato en `errores`, y los demás intentos no se afectan.
- Un intento cuenta como uso de la práctica en el momento en que ocurrió, según la hora del servidor (RN-47). Si llega tarde, alarga el fin estimado, sin pasar del inicio de la siguiente práctica. Si ocurrió después del fin, responde `409` con el motivo nuevo `PRACTICA_TERMINADA`. El primero en formación llena el tiempo de cierre de la sesión, si faltaba.
- Sesiones de prueba (RF-39a, RN-41, RN-44): `POST /v1/sesiones-practica` admite `finalidad`, `ORDINARIA` o `PRUEBA`. Si falta, es ordinaria. Un administrador abre la de prueba, solo con una cuenta de prueba, sin grupo, y puede decir qué tutor acompaña con `tutorAcompananteId`. Quien tiene los dos roles actúa según la finalidad. Si pierde el rol con el que abrió la práctica y conserva el otro, solo puede cerrarla.
- `POST /v1/sesiones-practica/{id}/desconexiones`: el sitio informa cuántas veces se desconectó el dispositivo en toda la sesión, y queda el mayor de los totales (RF-39a, RN-47). Vale también si la práctica ya terminó. No extiende la sesión de acceso.
- `PATCH /v1/sesiones-practica/{id}`: ajusta una práctica abierta (RF-11, RN-49). El tiempo de cierre, de 1 a 30 segundos, queda en la sesión y en el perfil del estudiante, en una transacción. El modo de narración cambia solo en la sesión.
- Módulo `progreso`, con la sesión guiada ordinaria (RF-45, RF-39a, RN-41, ADR-0022). `POST /v1/sesiones-practica`: un tutor abre la práctica de un estudiante propio, sin sus credenciales. La sesión queda a nombre del estudiante, con un código al azar como `4827-1536`, el grupo y la metodología que rigen (RN-23) y las preferencias de su perfil. Repetir la petición con el mismo `id` no abre otra.
- `GET /v1/sesiones-practica/{id}`: la misma sesión después de recargar la página, y si ya terminó. `POST /v1/sesiones-practica/{id}/cierre` la cierra, también si el estudiante ya no es del tutor. Solo las usa quien la abrió.
- `POST /v1/sesiones-practica/{id}/actividad`: el sitio informa cada 5 minutos que hubo uso. Tras una hora sin actividad, la práctica termina para todos, en la última (RN-47).
- Una sola práctica abierta por estudiante (RN-47): la de la misma persona se reemplaza sin preguntar; la que otra persona tiene activa pide confirmar con `cerrarAbierta`. Si el tutor pierde al estudiante, la siguiente operación responde `404` (RN-02).
- Campo `motivo` en los errores `409` que el sitio trata distinto: `ELEGIR_GRUPO` y `PRACTICA_ABIERTA`.
- Migración `actividad_de_la_sesion`: `SesionPractica` guarda la última actividad y si la hora de fin es estimada. En las sesiones que ya existan, la última actividad queda igual al inicio.
- `GET /v1/grupos/{id}`, `POST /v1/grupos/{id}/estudiantes` y `DELETE /v1/grupos/{id}/estudiantes/{estudianteId}`: un tutor ve un grupo suyo, y agrega o quita a sus estudiantes (RF-31, RN-21). Quitar vale solo para ese grupo, no borra nada y, si era el grupo principal del estudiante, lo deja sin ninguno. Un registro previo no entra en un grupo hasta que se active la cuenta (RN-05).
- `POST /v1/grupos`, `GET /v1/grupos` y `PATCH /v1/grupos/{id}`: un tutor crea sus grupos, los ve y les cambia el nombre (RF-31, RN-21, RN-22). Un grupo nuevo queda vacío y con la metodología predeterminada. Con un grupo ajeno o inexistente responde el mismo `404`. Un administrador que no es tutor recibe `403`.
- Migración `nombre_de_grupo_unico`: un tutor no tiene dos grupos con el mismo nombre, y la API responde `409`. No distingue las mayúsculas, los espacios de más ni la forma Unicode de una tilde; las tildes sí distinguen. **Exige PostgreSQL 17** o posterior, por la intercalación `pg_c_utf8`.
- Módulo `contenidos`, que por ahora solo dice cuál es la metodología predeterminada (ADR-0022).
- `POST /v1/estudiantes/registros-previos`: un tutor o un administrador hace el registro previo de un menor de 18 años (RF-27, RN-05). No recibe datos del menor: solo quedan un seudónimo generado, la marca de menor, el rol y, si corresponde, el vínculo con el tutor. También en producción con el texto ficticio.
- Seudónimo de una palabra y cuatro cifras, como «Colibrí 4827». Un bloqueo de PostgreSQL impide que dos registros simultáneos reciban el mismo. Si ya existe, se genera otro, con 5 intentos en total.
- `POST /v1/estudiantes/{id}/autorizacion-acudiente`: un administrador registra que el acudiente firmó (RF-51, RN-05, RN-14). Guarda la versión, la fecha de la firma y quién la registró, y rechaza cualquier dato del acudiente. La fecha va desde el 1 de enero de 2026 hasta hoy en Colombia. Si ya hay una sin retirar, responde `409`. En producción responde `503` mientras el texto del acudiente sea ficticio.
- `POST /v1/estudiantes/{id}/activacion`: un tutor del estudiante o un administrador envía el nombre y la edad, de 1 a 17 años (RF-27, RN-05). En una transacción quedan los datos, la cuenta activa, las preferencias iniciales y el código de acceso. Sin la autorización vigente responde `409` y no guarda nada. En producción no vale una registrada con el texto ficticio.
- La lista de un tutor lee los vínculos y las cuentas en un mismo instante: si pierde el vínculo mientras se arma, no recibe el nombre de un menor recién activado (RN-02).
- Tutor de un estudiante (RF-27, RN-04, RN-21, ADR-0022): el administrador lo elige con `tutorId` en `POST /v1/estudiantes` o después, con `POST /v1/estudiantes/{id}/tutores`. Los tutores que ya tenía siguen. Si la persona elegida no es un tutor con la cuenta activa, responde `409`. Un tutor que elige un tutor recibe `403`.
- `DELETE /v1/estudiantes/{id}/tutores/{tutorId}`: un administrador o el mismo tutor termina el vínculo. La fila queda, inactiva. Repetirlo no cambia nada: el administrador recibe `204`, y el tutor también mientras el estudiante siga en un grupo suyo. Si ya no es suyo, el tutor recibe `404`.
- `GET /v1/tutores`: el administrador ve los tutores con cuenta activa (RF-27, RF-29).
- `POST /v1/estudiantes/{id}/codigo`: un tutor del estudiante o un administrador genera un código nuevo (RN-06, ADR-0021). El anterior deja de servir y se borran, en la misma transacción, las sesiones abiertas con código.
- `POST /v1/estudiantes/cuentas-de-prueba`: el administrador crea una cuenta ficticia, sin edad, autorización, código ni tutor (RN-41, RN-44). También en producción con el texto ficticio. No admite después un tutor ni un código.
- Un tutor recibe el mismo `404` si el estudiante no existe, está suprimido o no es suyo (RF-29, RN-02).
- `POST /v1/estudiantes`: un tutor o un administrador crea la cuenta de un estudiante de 18 años o más (RF-27, RN-04, RN-14). En una transacción quedan la cuenta activa, el rol, la autorización de datos del titular, las preferencias iniciales, el código de acceso y, si la crea un tutor, el vínculo con él. Con menos de 18 años responde `400` y no guarda nada. En producción responde `503` mientras el texto de la autorización sea ficticio.
- `GET /v1/estudiantes`: el tutor ve los que tienen un vínculo activo con él o están en un grupo suyo; el administrador, todos, con sus tutores (RF-29, RN-02).
- Código de acceso de seis cifras (RN-06, ADR-0024). Está solo en la respuesta que lo crea; la base guarda su huella HMAC-SHA-256. Si ya es de otra cuenta, se genera otro, con 5 intentos en total. Todavía no abre una sesión: eso llega con RF-30.
- Variable `SECRETO_CODIGOS`, de 32 caracteres como mínimo. **En producción es obligatoria:** sin ella no arrancan la API, la carga inicial ni el comando del primer administrador. En desarrollo hay un valor público por defecto. `docker-compose.yml` lleva ese mismo valor, porque la imagen corre como producción.
- Módulo `grupos`, con los vínculos entre tutores y estudiantes (ADR-0022), e `IdentidadService`, el servicio público de `identidad`.
- Texto ficticio propio para la autorización que da el acudiente, con su versión.
- `POST /v1/usuarios`: un administrador crea la cuenta de un tutor o de otro administrador (RF-56, RF-29, RN-11, RN-14). En una transacción quedan la cuenta activa sin contraseña, el rol, la autorización de datos y un enlace de 24 horas, que llega al correo de la persona y no aparece en la respuesta. Un correo en uso responde `409`. En producción responde `503` mientras falte el servicio de correo o el texto definitivo de la autorización.
- `POST /v1/recuperacion-contrasena`: pide un enlace de un solo uso, de 1 hora, para tutores y administradores (RF-56, RN-13, ADR-0021). Responde `202` siempre igual, sin esperar la búsqueda de la cuenta ni el envío. La base guarda solo la huella del token.
- `POST /v1/recuperacion-contrasena/cambio`: crea la contraseña nueva con el enlace. En una transacción cambia la huella, invalida los demás enlaces de la cuenta y cierra las sesiones abiertas con contraseña. Un enlace que no sirve recibe siempre el mismo `410`. No abre una sesión.
- Límites de la recuperación (RNF-06): 3 solicitudes por correo y 20 por IP en 1 hora, y 20 usos fallidos de enlaces por IP en 1 hora. El cambio correcto borra los fallos de entrada de ese correo, pero no los de la IP.
- Un solo punto de envío de correos (`CorreoService`). Todavía no hay un servicio real: fuera de producción muestra el correo en la terminal, con el enlace solo en su línea y sin punto. Con `NODE_ENV=production`, pedir el enlace y crear cuentas responden `503`.
- `POST /v1/sesion-acceso`: entrada de tutores y administradores con correo y contraseña (RF-56, RF-29, ADR-0021). Abre la sesión en la cookie y cierra la que tenía ese navegador. El `401` es igual si el correo no existe, si la contraseña está errada o si la cuenta no puede entrar. Una cuenta pendiente de aprobación recibe su aviso solo con la contraseña correcta. Cada entrada borra las sesiones vencidas.
- Límites de intentos (RNF-06): 5 entradas fallidas en 15 minutos por correo e IP, 20 en 1 hora por correo y 50 en 15 minutos por IP. Cada operación pública admite 120 peticiones por minuto desde una IP. Al pasarse responde `429`, con el tiempo que falta en el texto y en `Retry-After`, que el sitio puede leer. Los contadores viven en la memoria de la API, que no cree en `X-Forwarded-For`: antes de publicarla detrás de un proxy hay que decidir de dónde sale la IP.
- `pnpm administrador:crear`: comando de consola que crea el primer administrador con su autorización de datos (RF-56, RNF-05, ADR-0021). La contraseña no se muestra ni se recibe como argumento. Se detiene si ya hay un administrador y, en producción, mientras el texto de la autorización sea ficticio.
- Contraseñas con Argon2id (`@node-rs/argon2` 2.2.2): de 8 a 128 caracteres, con al menos una mayúscula y un símbolo. Solo se guarda la huella (RNF-06).
- `pnpm test:bd` usa otra base local, `braille_pruebas_comando`, que crea si falta.
- Control por rol en todas las operaciones (RF-29, RN-01, ADR-0021): cada una declara `@Roles` o `@Publica`, y la que no declara queda cerrada. Los roles se leen de la base en cada petición.
- `GET /v1/sesion-acceso`, `POST /v1/sesion-acceso/renovacion` y `DELETE /v1/sesion-acceso`: consultar la sesión y cuánto le queda, renovarla y salir. La cookie es `__Host-sesion_acceso`.
- `Cache-Control: no-store` en toda operación que exige sesión.
- Rechazo con 403 de las peticiones que cambian datos desde otros orígenes, y CORS con credenciales solo para `ORIGENES_WEB`.
- `pnpm test:bd` prueba también la API completa, en otra base local (`braille_pruebas_api`), que crea si falta.
- Sesiones de acceso (ADR-0021, RF-29, RN-03): tabla `SesionAcceso` y enumeración `MedioAcceso`, con la migración `sesion_acceso`, y el servicio que las abre, busca, renueva, cierra y limpia. Vencen tras 1 hora sin actividad y a las 24 horas de la entrada. Los roles salen de la cuenta y de la credencial.
- `src/arquitectura.spec.ts` comprueba el orden entre los módulos y que ninguno use las tablas de otro (ADR-0022).
- Validación de las entradas con Zod (ADR-0023, RF-56, RNF-06): `ValidacionPipe` rechaza los datos inválidos y falla si a un cuerpo, una consulta o un parámetro de ruta le falta el esquema. Los errores salen en `errores`, como `{ campo, mensaje }`, sin repetir el valor recibido. Una prueba recorre todas las rutas y exige objetos estrictos, que rechazan los campos que el contrato no nombra.
- Carga inicial de datos (RF-08, RF-29, RN-28): `pnpm db:cargar` crea los 3 roles, la metodología por series, los módulos 0 a 3, los 6 puntos y las 27 letras. Se puede repetir: corrige lo que cambió, no borra nada y no crea cuentas. El contenedor la ejecuta en cada arranque, después de las migraciones.
- `pnpm test` compara los signos con `braille-core` (ADR-0006 y ADR-0020). La CI descarga `BryanVed/braille-frontend` en `develop` para hacerlo; en local usa `../braille-frontend` y, si no existe, omite la comparación con un aviso.
- Modelo relacional v2.1 en `prisma/schema.prisma` y la migración `modelo_v21`: 23 tablas, 21 enumeraciones, 32 restricciones `CHECK` y 9 índices únicos parciales. Reemplaza el borrador (`usuarios` e `intentos`), sin convertir sus datos: si hay alguno, la migración se detiene.
- `pnpm test:bd`: 122 pruebas de las reglas que garantiza PostgreSQL, incluido el inicio simultáneo de sesiones de investigación (RN-46) y la supresión de una cuenta (RN-19). Corren también en la CI.
- Flujo `.github/workflows/seguridad.yml`: Gitleaks revisa secretos en el historial y `pnpm audit --audit-level high` revisa vulnerabilidades en dependencias, en cada PR y en cada push a `main`.

### Cambiado

- Un estudiante es propio de un tutor si tiene un vínculo activo con él **o** está en un grupo suyo (RN-02). Vale para la lista, el código nuevo, la activación y el fin del vínculo.
- `GET /v1/estudiantes` agrega `grupos` y, para un tutor, `tieneVinculo`. Un administrador recibe el tutor de cada grupo. La lista del administrador sale ahora de un solo instante, como la del tutor.
- `DELETE /v1/estudiantes/{id}/tutores/{tutorId}`: si lo hace un administrador, el estudiante sale además de todos los grupos de ese tutor, en la misma transacción. Si lo hace el tutor, los grupos no cambian.
- CORS admite `PATCH` para los orígenes de `ORIGENES_WEB`.
- Una consulta (GET o HEAD) que se abre desde un enlace de otro sitio ya no extiende la sesión de acceso (ADR-0021, sección 4). Sigue exigiendo la sesión y el rol.
- `ORIGENES_WEB` se valida al arrancar: una lista vacía o un origen con barra final, ruta o comodín detiene la API y dice cómo corregirlo. Antes se aceptaba, aunque nunca coincidía con el del navegador.
- `README.md`: los próximos pasos usan los números de la especificación 0.6.2.
- Los alcances válidos en el título del PR (`.github/workflows/pr-title.yml`) son los de `docs/metodologia/flujo-de-trabajo.md`, iguales en los dos repos: `dispositivo`, `lectura`, `escritura`, `narracion`, `progreso`, `usuarios`, `dominio`, `api`, `ui`, `ci` y `deps`. Se quitan `identidad`, `contenidos`, `reportes`, `salud` y `prisma`.
- `CLAUDE.md`: alineado con la especificación 0.6.2 y los ADR aceptados: el acceso y registro del ADR-0015, los RF que tocan la API (incluido RF-56) y sin las diferencias que ya resolvieron los ADR. La aprobación del otro integrante en los PR pasa a ser opcional.
- `CLAUDE.md`: las ramas siguen Git Flow desde `develop` (`feature/RF-xx-…`) en lugar de ramas `prototipo/` desde `main`. La etiqueta `prototipo` se mantiene.

### Corregido

- Los errores no repiten la consulta de la dirección en `instance` ni en `detail`, y los de Fastify (JSON inválido, formato no admitido, tamaño excedido y dirección mal codificada o muy larga) salen en español.
- El mensaje de un error 500 ya no queda en el registro ni llega al cliente: puede traer datos personales. Se registran la operación, el tipo, el código y la traza.
- El check "Conventional Commits" no corría en ningún PR: `.github/workflows/pr-title.yml` usaba `pull_request_target`, que GitHub toma de la rama por defecto (`main`), donde el flujo no existe. Ahora usa `pull_request`.

### Seguridad

- Sin vulnerabilidades altas ni críticas en `pnpm audit`: `cross-spawn` 7.0.6 → 7.1.2 en el lockfile (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). `effect` 3.22.1 (GHSA-7589-6fvf-x4pw), `mysql2` 3.25.0 (GHSA-f763-mv98-7rv9) y `es-toolkit` 1.53.1 (GHSA-mc5p-3gj7-h877) van en `pnpm.overrides`, porque `prisma` 7.10.1 y `@nestjs/swagger` 12.0.2 fijan versiones vulnerables. Quitar cada una cuando el paquete que la trae ya use una versión corregida.
- Sin vulnerabilidades altas en `pnpm audit`, todo con versiones de parche: `zod` 4.6.5 → 4.6.7 (GHSA-mrhx-c7xc-m3w5); `prisma`, `@prisma/client` y `@prisma/adapter-pg` 7.10.0 → 7.10.1 (traen `deepmerge-ts` 8 y `mysql2` 3.24); `vitest` y `@vitest/coverage-v8` 4.1.11 → 4.1.12; `source-map-js` 1.2.2 en el lockfile. `vite` 8.3.7 queda declarado como `devDependency`: era un peer de `vitest` instalado automáticamente y fijado en 8.3.1.
