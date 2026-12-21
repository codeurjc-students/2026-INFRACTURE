# Infracture: una aplicación web para diseñar, ejecutar y analizar sistemas distribuidos de forma local

<p align="center">
  <img src="docs/images/infracture-logo.png" alt="Identidad visual de Infracture" width="1200">
</p>

**Infracture 0.1.0** es una aplicación web local para diseñar visualmente arquitecturas de sistemas distribuidos, ejecutarlas de forma controlada sobre Docker en el propio equipo y analizar su comportamiento con evidencias reales. Los usuarios anónimos pueden explorar proyectos publicados, perfiles públicos y grafos en solo lectura; los usuarios registrados gestionan su cuenta y avatar, crean proyectos privados o públicos con portadas SVG automáticas, diseñan escenarios sobre un canvas con seis tipos de componente (`HTTP Service`, `Load Balancer`, `Worker`, `PostgreSQL`, `Redis` y `RabbitMQ`), diez perfiles ejecutables y cuatro perfiles de carga reproducibles con Grafana k6, los ejecutan en redes Docker aisladas observando estados, logs por Server-Sent Events, gráficas de CPU/memoria y métricas Prometheus, y conservan el historial con snapshots congelados; el administrador gestiona cuentas, modera proyectos y controla la disponibilidad del catálogo del sistema. La aplicación se distribuye localmente por HTTPS en `https://localhost/` mediante un artefacto OCI de Docker Compose.

> **Estado del desarrollo:** Infracture sigue en desarrollo activo para ampliar y mejorar sus funcionalidades. La versión **`0.1.0`** corresponde a la entrega de funcionalidad básica (candidata integrada en `main`, con publicación oficial del tag `0.1` en [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131)).

## Capturas de pantalla de la versión 0.1

> *Pendientes de captura final ([`#130`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/130)) tras concluir el pulido visual del frontend. Se incorporarán capturas reales de la versión `0.1.0` cubriendo los recorridos de usuario anónimo, usuario registrado y administrador; los bocetos conceptuales de Fase 1 se conservan aparte en [Funcionalidades iniciales](docs/initial-features.md#bocetos-conceptuales-iniciales-fase-1).*

## Vídeo de la versión 0.1

> *Pendiente de grabación final ([`#130`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/130)) tras el pulido del frontend: vídeo de ~1 minuto con voz en off mostrando las funcionalidades principales de `0.1.0` separadas por tipo de usuario (anónimo, registrado y administrador). El detalle por actor y el guion del recorrido se recogen en [Funcionalidades](docs/features.md).*

## Funcionalidades previstas para próximas versiones

En las siguientes versiones se prevé incorporar la verificación y recuperación de cuenta por correo electrónico, la inyección controlada de fallos durante la ejecución (parada, reinicio y pausa/reanudación de componentes individuales, así como latencia dinámica en conexiones), la comparación entre ejecuciones y el análisis de impacto, funciones sociales en la comunidad de proyectos (seguimiento de perfiles, estrellas y clonación privada), la subida administrativa de iconos y funcionalidades avanzadas de aprendizaje como laboratorios guiados, gamificación educativa, conceptos explorados y un profesor consultivo de IA (*Lab Mentor*). El alcance detallado y el versionado de estas funcionalidades se concretarán en fases posteriores.

## Documentación

- [Funcionalidades](docs/features.md) — funcionalidades de la versión `0.1.0` agrupadas por tipo de usuario
- [Funcionalidades detalladas](docs/detailed-features.md) — estado actual (implementado, parcial y pendiente) y comportamiento real
- [Ejecución](docs/installation-and-usage.md) — instalación, configuración y uso local mediante Docker Compose OCI por plataforma
- [Guía de desarrollo](docs/development-guide.md) — tecnologías, herramientas, modelo del dominio, API REST, arquitecturas de servidor y cliente, control de calidad, despliegue, proceso de desarrollo y ejecución desde código
  - [Arquitectura de ejecución](docs/EXECUTION_ARCHITECTURE.md)
  - [API REST (OpenAPI y colección Postman)](docs/api/)
  - [Empaquetado Docker y variables de distribución](docker/README.md)
  - [Glosario del dominio](GLOSSARY.md)
  - [Decisiones de arquitectura (ADR)](docs/adr/)
  - [Mapa del código](docs/CODE_MAP.md)
- [Seguimiento](docs/tracking.md) — tablero GitHub Project, política de changelog/releases y condiciones de seguimiento
  - [Especificación de Fase 3 (`#60`)](docs/PHASE_3_SPEC.md)
- Inicio del proyecto
  - [Estado del arte](docs/state-of-the-art.md)
  - [Objetivos](docs/objectives.md)
  - [Metodología](docs/methodology.md)
  - [Funcionalidades iniciales](docs/initial-features.md)
  - [Análisis](docs/analysis.md)
- [Autores](docs/authors.md)
- Otros ficheros
  - [Changelog](CHANGELOG.md)
  - [Uso de herramientas de IA](#uso-de-herramientas-de-ia) ([registro detallado en `docs/AI_USAGE.md`](docs/AI_USAGE.md))

## Uso de herramientas de IA

Durante la Fase 1 se utilizó OpenAI Codex para investigar la temática, comparar referencias y ayudar a definir funcionalidades, pantallas y documentación. En la Fase 2 se utilizó como apoyo para explicar tecnologías, preparar la primera vertical técnica, desarrollar pruebas y configurar controles de calidad. El alumno revisa las propuestas y toma las decisiones finales.

Para la Fase 3 se ha utilizado un workflow híbrido en el que el alumno elige por issue o fragmento si implementa manualmente, con acompañamiento o delegando tareas concretas. Las skills locales adaptadas de Matt Pocock estructuran planificación, TDD y revisión; la verificación basada en pstack aporta evidencias de recorridos reales y Engram sirve de memoria suplementaria. Desde el 18 de octubre de 2026 se utiliza también Claude Code con el mismo workflow, y durante la Fase 3 han intervenido distintos agentes y revisores independientes (Codex, Claude Code y Antigravity/Gemini). La documentación, el código y las pruebas siguen siendo la referencia, y el alumno conserva la revisión y el commit.

El registro detallado de cada uso relevante, versión, configuración y verificación se conserva en [`docs/AI_USAGE.md`](docs/AI_USAGE.md).

### Arquitectura de asistencia con IA

[![Arquitectura de asistencia: Codex, documentación, Engram, skills, GitHub y revisión humana](docs/images/ai-workflow/ai-assistance-architecture.png)](docs/images/ai-workflow/ai-assistance-architecture.png)

### Flujo híbrido de desarrollo

El siguiente diagrama describe el procedimiento de trabajo acordado, desde la planificación hasta la entrega; las evidencias de implementación y verificación se consultan en las issues cerradas, pruebas y documentación de producto. Los nombres abreviados de implementación, TDD y revisión corresponden a las variantes locales `infracture-*`.

[![Flujo híbrido: planificación por issues, elección humana, implementación, revisión, verificación y commit manual](docs/images/ai-workflow/ai-development-workflow.png)](docs/images/ai-workflow/ai-development-workflow.png)

Las imágenes se pueden abrir para ampliar. [Whiteboard editable y referencias de las herramientas](https://www.tldraw.com/f/r_lZFRh_DcUIS4ObgfbN1?d=v-903.1912.4440.2792.page).
