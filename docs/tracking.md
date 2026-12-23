# Seguimiento

El trabajo se organiza en el [GitHub Project **2026-INFRACTURE**](https://github.com/orgs/codeurjc-students/projects/51). El tablero permite consultar las tareas de cada fase y su estado actual sin mantener una lista paralela en esta página.

Cada tarea de desarrollo se concreta en un *issue* con objetivo, alcance, criterios de aceptación, dependencias y forma de verificación. El trabajo se realiza en una rama y se integra mediante una *pull request* vinculada al issue. En la revisión se documentan los cambios, las pruebas ejecutadas y las limitaciones; los controles de CI comprueban el resultado antes de incorporarlo a `main`.

El [`CHANGELOG.md`](../CHANGELOG.md) resume los cambios relevantes entregados en cada versión. El [registro de uso de IA](AI_USAGE.md#criterio-de-registro) conserva las aportaciones materiales de IA al desarrollo, agrupadas por finalidad. Las decisiones de diseño se documentan en los [ADR](adr/) y en el [glosario](../GLOSSARY.md).

## Changelog y notas de versión

El changelog sigue [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) y está pensado para quien usa, instala o mantiene Infracture. Mientras no exista una versión publicada, todo va bajo `Unreleased` en `Added`; a partir de la primera release se usan únicamente las categorías con contenido (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` y `Security`).

Cada entrada describe de forma breve un cambio ya incorporado y su efecto real, evitando listar tareas internas, planes pendientes, operativa Git rutinaria o actividad de IA.

### Publicación de una versión

1. Contrastar `Unreleased` con el código y las pruebas que forman parte de la entrega, y mover esas entradas a `## [VERSIÓN] - AAAA-MM-DD`.
2. Preparar mediante *pull request* las versiones del repositorio (`backend/pom.xml`, `frontend/package.json` y `docker/docker-compose.yml`) para que coincidan con el tag de la release.
3. Publicar la release en GitHub sobre ese commit con notas revisadas a partir del changelog. El flujo automático construye y publica la imagen y el Compose OCI con la versión de la release y `latest`.
4. Abrir una segunda *pull request* para preparar el siguiente ciclo de desarrollo en `main` (`0.2.0-SNAPSHOT` / `0.2.0` / `:0.2`).
