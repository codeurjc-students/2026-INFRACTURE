---
status: accepted
date: 2026-12-13
---

# Carga de ejemplos con registro propio

## Contexto

La aplicación debe poder arrancar con datos e imágenes de ejemplo o sin ellos, y reiniciar sin duplicar ni pisar lo que haya cambiado alguien ([ID39](../PHASE_3_SPEC.md)). Los ejemplos tocan PostgreSQL y RustFS, y sus dueños son cuentas normales: se pueden editar, renombrar y borrar. También deben poder quitarse y volver a ponerse.

## Decisión

- **Una propiedad con tres modos.** `infracture.examples` (`INFRACTURE_EXAMPLES`) vale `off`, `load` o `remove`. Por defecto es `off`, y la plantilla `.env.example` trae `load`. `INFRACTURE_EXAMPLES_PASSWORD` es la primera contraseña de las dos cuentas y no tiene valor por defecto: una contraseña publicada en el repositorio sería una credencial conocida. Solo hace falta cuando hay que crear una cuenta.
- **Los carga la aplicación.** `ExampleLoader` se ejecuta después de `AdminInitializer`. Flyway crea únicamente la tabla, y ni el catálogo ni el administrador dependen de los ejemplos.
- **`example_records` recuerda lo cargado.** Cada ejemplo se anota en la misma transacción que crea sus datos. Lo anotado no se crea ni se cambia nunca más, aunque su dueño lo edite o lo borre.
- **Primero los datos, después las imágenes.** Los avatares y las portadas se guardan cuando los datos ya están confirmados. Si RustFS no responde, la aplicación arranca sin ellas y el siguiente arranque las completa.
- **Solo `remove` borra.** `off` no toca nada. `remove` pide el borrado recuperable ([ADR 0034](0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md)) de las cuentas anotadas y, en la misma transacción, quita sus anotaciones, para que `load` pueda volver a crearlas. Las busca por el id anotado, así que nunca borra una cuenta real con el mismo nombre. No hay botón ni endpoint: un reinicio de datos desde la administración queda fuera de alcance.
- **Solo la configuración detiene el arranque:** un modo desconocido o una contraseña que falta o no es válida. Cualquier otro fallo deja un aviso y se reintenta en el siguiente. Si una cuenta real ya usa el nombre o el correo de un ejemplo, ese ejemplo se omite y la cuenta no se toca.

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Cargar los ejemplos con una migración de Flyway | Una migración se aplica siempre y una sola vez: no se podrían desactivar, y no puede escribir en RustFS. |
| Buscar cada ejemplo por su nombre de usuario | Al renombrar la cuenta se duplicaría, y al borrarla volvería en el siguiente arranque. |
| Borrar los ejemplos con `off` | Dejar de cargarlos borraría sin avisar el trabajo hecho sobre ellos. |
| Encadenar `ProjectService` y `ScenarioService` en una transacción | `selectCoverScenarioIfMissing` actualiza la fila sin actualizar la entidad ya cargada, así que un guardado posterior perdería la portada elegida, y `saveGraph` llamaría a RustFS con la transacción abierta. `ProjectImporter` crea el proyecto entero en una. |

Se aceptan estos límites:

- `remove` borra también lo que alguien haya creado con las cuentas de ejemplo.
- Un proyecto o una cuenta de ejemplo borrados sueltos no vuelven hasta pasar por `remove` y `load`.
- Si se arranca con `load` antes de que termine el borrado, el nombre sigue ocupado y la cuenta se carga en un arranque posterior.
- Se supone una sola instancia del backend, como en el resto de la plataforma.

## Aplicación

Implementado para #118 con la migración [`V35__create_example_records.sql`](../../backend/src/main/resources/db/migration/V35__create_example_records.sql), [`ExampleLoader`](../../backend/src/main/java/es/codeurjc/infracture/examples/application/ExampleLoader.java), [`ExampleData`](../../backend/src/main/java/es/codeurjc/infracture/examples/application/ExampleData.java) y [`ProjectImporter`](../../backend/src/main/java/es/codeurjc/infracture/project/application/ProjectImporter.java). Lo comprueban [`ExampleDataTests`](../../backend/src/test/java/es/codeurjc/infracture/examples/application/ExampleDataTests.java), [`ExampleLoaderTests`](../../backend/src/test/java/es/codeurjc/infracture/examples/application/ExampleLoaderTests.java), [`ExampleLoaderIntegrationTests`](../../backend/src/test/java/es/codeurjc/infracture/examples/persistence/ExampleLoaderIntegrationTests.java), [`ExamplesApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/examples/api/ExamplesApiSystemTests.java) y [`examples.spec.ts`](../../frontend/test/execution/examples.spec.ts).

## Referencias

- [Spring Boot: `ApplicationRunner`](https://docs.spring.io/spring-boot/reference/features/spring-application.html#features.spring-application.command-line-runner).
- [CWE-1392: uso de credenciales por defecto](https://cwe.mitre.org/data/definitions/1392.html).
