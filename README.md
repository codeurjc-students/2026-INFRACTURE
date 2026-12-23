# Infracture: una aplicación web para diseñar, ejecutar y analizar sistemas distribuidos de forma local

<p align="center">
  <img src="docs/images/infracture-logo.png" alt="Identidad visual de Infracture" width="1200">
</p>

**Infracture 0.1** es una aplicación web local para diseñar visualmente arquitecturas de sistemas distribuidos, ejecutarlas de forma controlada sobre Docker en el propio equipo y observar su comportamiento con datos reales. Los visitantes pueden explorar proyectos publicados, perfiles públicos con mapa de actividad y escenarios en modo solo lectura. Los usuarios registrados gestionan su perfil, biografía, avatar y proyectos fijados, organizan sus proyectos privados o públicos con portadas generadas automáticamente, diseñan escenarios sobre un lienzo con seis tipos de componente (`HTTP Service`, `Load Balancer`, `Worker`, `PostgreSQL`, `Redis` y `RabbitMQ`) y carga sintética reproducible, lanzan experimentos en redes Docker aisladas observándolos en tiempo real en **Live** y revisan las ejecuciones terminadas en **Runs** con gráfica, medidas por componente y reproducción. El administrador gestiona cuentas, modera proyectos y controla la disponibilidad del catálogo. La aplicación se sirve localmente por HTTPS en `https://localhost/` a través de Docker Compose.

> **Estado del desarrollo:** Infracture sigue en desarrollo activo para ampliar y mejorar sus funcionalidades. La versión **0.1** recoge la funcionalidad básica del proyecto.

## Capturas de pantalla de la versión 0.1

Las siguientes capturas muestran la aplicación real en su versión **0.1**. El recorrido completo por los tres tipos de usuario (incluyendo perfiles, proyectos y paneles de administración) está en [Funcionalidades](docs/features.md).

### Portada

<p align="center">
  <img src="docs/images/v0.1/01-landing.png" alt="Página de entrada de Infracture 0.1" width="900">
</p>
<p align="center"><em>Página de entrada con acceso a la exploración pública y al registro.</em></p>

### Exploración pública (`Discover`)

<p align="center">
  <img src="docs/images/v0.1/02-discover.png" alt="Exploración pública de diseños en Discover" width="900">
</p>
<p align="center"><em>Diseños publicados recorridos de uno en uno o en lista, con filtro por componentes.</em></p>

### Editor de escenarios (`Design`)

<p align="center">
  <img src="docs/images/v0.1/07-scenario-design.png" alt="Editor visual de escenarios Design" width="900">
</p>
<p align="center"><em>Lienzo a pantalla completa con los seis tipos de componente, la carga y el minimapa.</em></p>

### Ejecución en vivo (`Live`)

<p align="center">
  <img src="docs/images/v0.1/08-scenario-live.png" alt="Vista Live durante una ejecución real en Docker" width="900">
</p>
<p align="center"><em>Experimento corriendo en Docker con tráfico por conexión, gráfica y medidas en tiempo real.</em></p>

### Análisis y reproducción (`Runs`)

<p align="center">
  <img src="docs/images/v0.1/09-scenario-runs.png" alt="Vista Runs de una ejecución terminada" width="900">
</p>
<p align="center"><em>Ejecución terminada con resumen automático, reproductor temporal y medidas de cada componente.</em></p>

## Vídeo de la versión 0.1

[Ver vídeo en YouTube](https://youtu.be/6c4dIpY_lAg)

- [Visitante](https://youtu.be/6c4dIpY_lAg?t=31) (0:31)
- [Usuario registrado](https://youtu.be/6c4dIpY_lAg?t=68) (1:08)
- [Administrador](https://youtu.be/6c4dIpY_lAg?t=209) (3:29)

## Funcionalidades previstas para próximas versiones

En las siguientes versiones se prevé incorporar la verificación de correo y recuperación de contraseña, la inyección controlada de fallos durante una ejecución (parada, reinicio y pausa de componentes individuales, así como latencia dinámica en conexiones), la comparación entre ejecuciones y el análisis de impacto, funciones sociales en la comunidad de proyectos (seguimiento de perfiles, estrellas y clonación privada), la subida administrativa de iconos para el catálogo y funcionalidades avanzadas de aprendizaje como laboratorios guiados, gamificación educativa, conceptos explorados y un profesor consultivo de IA (*Lab Mentor*).

## Documentación

- [Funcionalidades](docs/features.md)
- [Funcionalidades detalladas](docs/detailed-features.md)
- [Ejecución](docs/installation-and-usage.md)
- [Guía de desarrollo](docs/development-guide.md)
  - [Decisiones de arquitectura (ADR)](docs/adr/)
- [Seguimiento](docs/tracking.md)
- Inicio del proyecto
  - [Estado del arte](docs/state-of-the-art.md)
  - [Objetivos](docs/objectives.md)
  - [Metodología](docs/methodology.md)
  - [Funcionalidades iniciales](docs/initial-features.md)
  - [Análisis](docs/analysis.md)
- [Autores](docs/authors.md)
- Otros ficheros
  - [Changelog](CHANGELOG.md)
  - [Uso de herramientas de IA](#uso-de-herramientas-de-ia) ([`AI_USAGE.md`](docs/AI_USAGE.md))

## Uso de herramientas de IA

Durante la Fase 1 se utilizó OpenAI Codex para investigar la temática, comparar referencias y ayudar a definir funcionalidades, pantallas y documentación. En la Fase 2 se utilizó como apoyo para explicar tecnologías, preparar la primera vertical técnica, desarrollar pruebas y configurar controles de calidad.

En la Fase 3 se ha trabajado con un flujo híbrido en el que el alumno decide por tarea si implementa manualmente, con acompañamiento o delegando partes concretas, apoyándose en OpenAI Codex, Claude Code y Google Antigravity (Gemini) coordinados con T3 Code, con revisiones independientes y pruebas automatizadas. La documentación, el código y las pruebas siguen siendo la referencia, y el alumno revisa las propuestas y realiza los commits. El registro detallado de cada aportación relevante se conserva en [`docs/AI_USAGE.md`](docs/AI_USAGE.md).

### Arquitectura de asistencia con IA

[![Arquitectura de asistencia: Codex, documentación, Engram, skills, GitHub y revisión humana](docs/images/ai-workflow/ai-assistance-architecture.png)](docs/images/ai-workflow/ai-assistance-architecture.png)

### Flujo híbrido de desarrollo

[![Flujo híbrido: planificación por issues, elección humana, implementación, revisión, verificación y commit manual](docs/images/ai-workflow/ai-development-workflow.png)](docs/images/ai-workflow/ai-development-workflow.png)

Las imágenes se pueden abrir para ampliar. [Whiteboard editable y referencias de las herramientas](https://www.tldraw.com/f/r_lZFRh_DcUIS4ObgfbN1?d=v-903.1912.4440.2792.page).
