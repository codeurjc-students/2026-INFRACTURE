# Seguimiento

El trabajo se organiza en el [GitHub Project **2026-INFRACTURE**](https://github.com/orgs/codeurjc-students/projects/51). El tablero permite consultar las tareas de cada fase y su estado actual sin mantener una lista paralela en esta página.

Cada tarea de desarrollo se concreta en un *issue* con objetivo, alcance, criterios de aceptación, dependencias y forma de verificación. El trabajo se realiza en una rama y se integra mediante una *pull request* vinculada al issue. En la revisión se documentan los cambios, las pruebas ejecutadas y las limitaciones; los controles de CI comprueban el resultado antes de incorporarlo a `main`.

El [`CHANGELOG.md`](../CHANGELOG.md) resume los cambios relevantes entregados en cada versión. El [registro de uso de IA](AI_USAGE.md#criterio-de-registro) conserva las aportaciones materiales de IA al desarrollo, agrupadas por finalidad. Las decisiones de diseño se documentan en los [ADR](adr/) y en el [glosario](../GLOSSARY.md).

## Planificación y avance real

La [planificación inicial](methodology.md#fechas) se conserva tal como se propuso. Esta tabla la compara con lo ocurrido y recoge la previsión vigente, actualizada el 26 de diciembre de 2026.

| Fase | Fin planificado | Fin real | Diferencia | Estado | Previsión actual |
| --- | --- | --- | --- | --- | --- |
| Fase 1: Definición | 15/09/2026 | 13/08/2026 | 33 días antes | Terminada | — |
| Fase 2: Tecnologías y calidad | 15/10/2026 | 27/09/2026 | 18 días antes | Terminada | — |
| Fase 3: Versión 0.1 | 30/11/2026 | 23/12/2026 | 23 días después | Terminada | — |
| Fase 4: Versión 0.2 | 31/12/2026 | — | — | En preparación | Enero de 2027; como máximo, 15/02/2027 |
| Fase 5: Versión 1.0 | 31/01/2027 | — | — | Pendiente | 28/02/2027 |
| Fase 6: Memoria | 15/05/2027 | — | — | Pendiente | 15/05/2027 |
| Fase 7: Defensa | 15/06/2027 | — | — | Pendiente | 15/06/2027 |

La Fase 3 terminó más tarde de lo previsto porque reunió la base de toda la aplicación: cuentas, proyectos, editor, motor de ejecución con Docker, observación, historial, administración y publicación. El adelanto de las dos primeras fases no lo compensó, y la Fase 4 empieza cuando estaba previsto que terminara. La previsión de la Fase 5 cuenta con cerrar la Fase 4 en enero.

## Changelog y notas de versión

El changelog sigue [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) y está pensado para quien usa, instala o mantiene Infracture. Los cambios posteriores a la última versión publicada van bajo `Unreleased`, solo en las categorías con contenido (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` y `Security`).

Cada entrada describe de forma breve un cambio ya incorporado y su efecto real, evitando listar tareas internas, planes pendientes, operativa Git rutinaria o actividad de IA.

### Publicación de una versión

1. Contrastar `Unreleased` con el código y las pruebas que forman parte de la entrega, y mover esas entradas a `## [VERSIÓN] - AAAA-MM-DD`.
2. Preparar mediante *pull request* las versiones del repositorio (`backend/pom.xml`, `frontend/package.json` con su `package-lock.json` y `docker/docker-compose.yml`) para que coincidan con el tag de la release.
3. Publicar la release en GitHub sobre ese commit con notas revisadas a partir del changelog. El flujo automático construye y publica la imagen y el Compose OCI con la versión de la release y `latest`.
4. Abrir una segunda *pull request* para preparar el siguiente ciclo de desarrollo en `main`. Tras la `0.1` fueron `0.2.0-SNAPSHOT`, `0.2.0` y `:0.2`, en ese orden de ficheros.
