# Spec: Fase 4 — Infracture 0.2.0, romper, entender y arreglar

**Fecha:** 26 de diciembre de 2026. **Alcance:** toda la funcionalidad intermedia y la versión 0.2.0. **Estado:** pendiente de implementación. **Pruebas:** navegador y API pública con PostgreSQL, RustFS, Docker y buzón de correo reales en un entorno aislado, con las seis categorías por funcionalidad.

**Idiomas:** esta copia se conserva en español; la issue `[Spec]` contiene su traducción al inglés, con los mismos identificadores US, ID y TD.

Los detalles que quedan abiertos aparecen en cada issue como «Before implementation, resolve». Se cierran con un [grill antes de cada issue](#grill-antes-de-cada-issue).

## Problem Statement

Infracture 0.1 permite diseñar un sistema distribuido, ejecutarlo y ver sus métricas. Pero los sistemas distribuidos se entienden cuando algo falla, y en la 0.1 eso no se puede provocar: si un componente se cae, el experimento termina.

Tampoco se puede comprobar si un cambio en el diseño lo hizo más resistente, copiar un diseño de otra persona para probarlo ni recuperar una cuenta cuya contraseña se ha olvidado.

## Solution

En Infracture 0.2, quien tiene un experimento en marcha puede parar un componente, pausarlo, dejarlo sin CPU, retrasar una conexión o cambiar la carga. El experimento sigue vivo mientras tanto. Infracture muestra a quién debería afectar cada fallo según el diseño y a quién afecta de verdad, y al final lo resume en una frase con su tiempo de recuperación.

Después se puede cambiar el diseño, activar reintentos o un cortacircuitos, repetir el experimento y comparar las dos ejecuciones.

Los diseños públicos se pueden clonar y marcar con estrellas, y se puede seguir a sus autores. Las cuentas verifican su correo con un código y recuperan la contraseña del mismo modo.

```mermaid
flowchart LR
    A["Diseñar"] --> B["Ejecutar con carga continua"]
    B --> C["Provocar un fallo"]
    C --> D["Ver impacto esperado y observado"]
    D --> E["Quitar el fallo y ver la recuperación"]
    E --> F["Arreglar el diseño"]
    F --> B
    E --> G["Comparar ejecuciones"]
```

## User Stories

### Motor

1. Como propietario, quiero que la carga siga hasta que pulse `Stop`, para observar el experimento sin que el tráfico se corte solo. (US401)
2. Como propietario, quiero que el límite de tiempo del servidor siga cerrando el experimento, para que nada quede en marcha por olvido. (US402)
3. Como propietario, quiero que una base de datos o una cola conserve sus datos al volver, para ver una recuperación real. (US403)
4. Como propietario, quiero que `Stop` borre esos datos, para que cada ejecución empiece igual. (US404)
5. Como propietario, quiero que se conserven los registros del final de una ejecución larga, para estudiar un fallo provocado en los últimos minutos. (US457)
6. Como propietario, quiero que mis acciones se noten al momento, para relacionar lo que hago con lo que veo. (US405)
7. Como propietario, quiero ver todos los eventos en directo y en orden, para no sacar conclusiones equivocadas. (US406)
8. Como persona que instala Infracture, quiero que en reposo apenas consulte la base de datos, para que no gaste recursos sin motivo. (US407)

### Fallos

9. Como propietario, quiero parar de golpe cualquier componente, para simular una caída real. (US408)
10. Como propietario, quiero volver a arrancarlo, para observar cómo se recupera el sistema. (US409)
11. Como propietario, quiero que el experimento siga vivo mientras hay un fallo activo, para estudiar sus efectos. (US410)
12. Como propietario, quiero que se señale lo que cae sin esperarse, para descubrir debilidades del diseño. (US411)
13. Como propietario, quiero fijar cuánto dura un fallo, para provocar cortes breves y repetibles. (US412)
14. Como propietario, quiero quitar antes de tiempo un fallo con duración, para no perder el control. (US413)
15. Como propietario, quiero tener varios fallos a la vez, para estudiar cómo se combinan. (US414)
16. Como propietario, quiero saber cuándo no se pudo aplicar un fallo, para no sacar conclusiones de algo que no ocurrió. (US458)
17. Como propietario, quiero que `Stop`, el límite de tiempo o un reinicio del servidor durante un fallo lo limpien todo, para que no quede nada en marcha. (US459)
18. Como propietario, quiero pausar y reanudar un componente, para ver qué pasa cuando no responde pero sigue ahí. (US415)
19. Como propietario, quiero retrasar una conexión, para simular una red lenta. (US416)
20. Como propietario, quiero retrasar también el tráfico que envía la carga, para simular clientes lejanos. (US417)
21. Como propietario, quiero bajar o subir la CPU de un componente, para ver si es el cuello de botella. (US418)
22. Como propietario, quiero parar y reanudar solo la carga, para ver cómo se vacía una cola. (US419)
23. Como propietario, quiero subir o bajar la carga en marcha, con duración si quiero, para simular un pico. (US420)
24. Como propietario, quiero que cada tramo de carga conserve sus propios resultados, para que un pico no oculte el resto. (US460)
25. Como propietario, quiero que estos cambios no toquen mi diseño, para repetir el experimento desde el mismo punto. (US421)
26. Como propietario, quiero ser el único que puede actuar sobre mi experimento, para que nadie lo altere. (US422)
27. Como persona que usa el teclado o un lector de pantalla, quiero provocar y quitar fallos sin ratón, para usar la aplicación igual que las demás. (US423)

### Análisis

28. Como propietario, quiero ver a quién debería afectar un fallo según mi diseño, para comprobar si lo entiendo. (US424)
29. Como propietario, quiero ver a quién afecta de verdad, para compararlo con lo esperado. (US425)
30. Como propietario, quiero una frase que resuma cada fallo, para entenderlo sin leer gráficas. (US426)
31. Como propietario, quiero saber cuánto tardó en recuperarse, para medir si mejoro. (US427)
32. Como propietario, quiero ver los fallos marcados en la reproducción, para relacionarlos con las métricas. (US428)
33. Como propietario, quiero comparar dos ejecuciones del mismo escenario, para saber si mi arreglo funcionó. (US429)
34. Como propietario, quiero que la comparación diga qué cambió en el diseño, para atribuir la diferencia a su causa. (US430)
35. Como propietario, quiero que los resúmenes sigan disponibles cuando caduquen las métricas, para no perder lo aprendido. (US431)
36. Como persona que no distingue bien los colores o no usa ratón, quiero entender el impacto, las marcas y las gráficas, para sacar las mismas conclusiones que las demás. (US461)

### Resistencia

37. Como propietario, quiero activar reintentos en un servicio que llama a otro, para aguantar fallos sueltos. (US432)
38. Como propietario, quiero activar un cortacircuitos, para que un servicio caído no arrastre a quien lo llama. (US433)
39. Como propietario, quiero que no se repitan las peticiones que crean datos, para que no aparezcan duplicados. (US434)
40. Como propietario, quiero ver los reintentos y el estado del cortacircuitos, para saber si han ayudado. (US435)

### Comunidad

41. Como persona registrada, quiero duplicar un escenario mío, para probar un cambio sin perder el original. (US436)
42. Como persona registrada, quiero clonar un escenario público en uno de mis proyectos o en uno nuevo, para probarlo sin montarlo a mano. (US437)
43. Como persona registrada, quiero clonar un proyecto entero, para partir de un conjunto completo. (US438)
44. Como autor, quiero que las copias no incluyan mis ejecuciones, para no exponer datos privados. (US439)
45. Como persona registrada, quiero un aviso antes de añadir una copia a un proyecto público, para no publicar sin querer. (US463)
46. Como persona registrada, quiero dar y quitar una estrella a un proyecto, para señalar lo que me interesa. (US440)
47. Como visitante, quiero ver cuántas estrellas tiene un proyecto y cómo han crecido, para saber si interesa. (US441)
48. Como visitante, quiero ordenar Discover por estrellas y por tendencia, para encontrar lo más valorado y lo que destaca ahora. (US442)
49. Como persona registrada, quiero seguir a un autor y filtrar Discover por quienes sigo, para encontrar lo que publican. (US443)
50. Como persona registrada, quiero que mi lista de estrellas sea privada y que mis listas de seguidores y seguidos sean privadas por defecto con opción de hacerlas públicas, para decidir qué comparto. (US444)
51. Como visitante, quiero iniciar sesión y volver al mismo sitio cuando intento clonar, dar una estrella o seguir, para no perder lo que estaba viendo. (US462)
52. Como autor, quiero que mi proyecto desaparezca de listas y filtros al retirarlo o borrarlo, para decidir qué se ve. (US464)

### Cuentas

53. Como persona nueva, quiero entrar nada más registrarme, para empezar sin esperas. (US445)
54. Como persona registrada, quiero verificar mi correo con un código, para demostrar que es mío. (US446)
55. Como persona registrada, quiero que se me explique qué falta cuando algo exige verificar el correo, para saber cómo seguir. (US447)
56. Como persona registrada, quiero confirmar el correo nuevo antes de cambiarlo, para no perder la cuenta por una errata. (US448)
57. Como persona registrada, quiero cancelar un cambio de correo pendiente, para seguir con el que tenía. (US466)
58. Como persona registrada, quiero recuperar mi contraseña con un código, para volver a entrar. (US449)
59. Como persona registrada, quiero un aviso cuando cambia mi correo o mi contraseña, para detectar un acceso ajeno. (US450)
60. Como persona registrada, quiero que la recuperación de contraseña no revele si mi correo tiene cuenta, para proteger mi privacidad. (US451)
61. Como persona registrada, quiero seguir dentro cuando se reinicia el servidor, para no perder lo que hacía. (US452)
62. Como persona que instala Infracture, quiero que el correo funcione sin configurar nada y poder poner un servicio real, para usar el mismo producto en local y desplegado. (US453)
63. Como persona registrada, quiero poder registrarme y cambiar mi contraseña aunque el correo no funcione, para no quedarme bloqueada. (US465)

### Entrega

64. Como persona nueva, quiero ejemplos pensados para romperse, para aprender desde el primer minuto. (US454)
65. Como persona que usa la 0.1, quiero actualizar sin perder datos, para seguir con mis proyectos. (US455)
66. Como persona que evalúa el proyecto, quiero documentación, capturas y vídeo de lo que hace la 0.2, para comprobarlo. (US456)

## Implementation Decisions

### Arquitectura

- **ID401.** Se mantiene el monolito modular y el flujo controlador → servicio → repositorio. Fallos y análisis viven en `execution`; estrellas y seguimiento, junto a proyectos e identidad; el correo, en un módulo propio pequeño que usa `identity`.
- **ID402.** El vocabulario es el del glosario: FaultAction, Clone, Star y Follow. Una FaultAction es la petición de alterar un componente o una conexión de una Execution, con su inicio, su fin y su resultado.
- **ID403.** El estado sigue en PostgreSQL y el motor sigue revisándolo de forma periódica. El aviso solo adelanta la revisión: si se pierde, no se pierde la acción.

### Motor

- **ID404.** Los cuatro perfiles de carga dejan de tener duración. La carga corre hasta `Stop` o hasta el límite del servidor, y terminar así es normal. El cambio sube la versión del contrato y migra los escenarios guardados sin tocar los snapshots (ADR 0010). Revisa el ADR 0016 y lo que se midió para cargas de diez minutos, como los registros guardados por componente.
- **ID405.** Los eventos de una misma ejecución se confirman en orden. La pestaña no puede saltarse ninguno.
- **ID406.** PostgreSQL y RabbitMQ usan un volumen propio de la ejecución, con sus etiquetas. `Stop` lo borra siempre. Redis sigue volviendo vacío, como una caché real.
- **ID407.** El motor despierta con un aviso y, con un experimento en marcha, sigue revisando cada 2 segundos. En reposo no consulta de forma continua.

### Fallos

- **ID408.** Mientras hay una FaultAction activa, ninguna caída termina la Execution. Al terminar la última empieza un margen de 60 segundos; después se aplican las reglas de la 0.1. Un fallo del propio motor o de Docker sigue terminando la ejecución.
- **ID409.** Solo hay una FaultAction activa por componente o conexión. La base de datos lo garantiza.
- **ID410.** La petición se guarda y responde; el motor la aplica después. La interfaz distingue pedida, activa, terminada y fallida. Docker queda siempre fuera de las transacciones.
- **ID411.** Parar es una señal inmediata, sin cierre ordenado. Arrancar reutiliza el mismo contenedor.
- **ID412.** La duración va de 5 segundos a 10 minutos y la controla el servidor. No depende de que el navegador siga abierto.
- **ID413.** La latencia exige una pieza intermedia en cada conexión desde el arranque, porque no se puede añadir en marcha. Es infraestructura: no aparece en el lienzo ni cuenta como componente.
- **ID414.** La CPU se expresa en porcentaje del límite normal de cada componente, del 10 % al 200 %.
- **ID415.** Cambiar el ritmo de la carga arranca un generador nuevo y retira el anterior, porque k6 2 no permite cambiarlo en marcha. El resumen final tiene un tramo por ritmo: no se puede obtener un percentil a partir de otros.
- **ID416.** El proxy de Docker solo se abre a las llamadas nuevas que hacen falta: pausar, reanudar y actualizar un contenedor. El cambio se hace igual en todas las copias de sus reglas.

### Análisis

- **ID417.** El impacto esperado se calcula en el servidor con un recorrido en anchura del grafo, desde el componente afectado hacia quienes dependen de él. Tiene en cuenta la redundancia de un Load Balancer y las dependencias que un perfil tolera, como la caché de `CACHE_ASIDE`.
- **ID418.** El impacto observado sale de estados, errores y latencia medidos antes y durante el fallo. Cada componente queda como afectado y esperado, afectado sin esperarse, o esperado y no afectado. Lo que no se pudo medir aparece como desconocido.
- **ID419.** El resumen de cada fallo se calcula en el servidor y se guarda con la ejecución. No caduca con los eventos y las métricas. La fase 5 podrá usarlo para evaluar laboratorios.
- **ID420.** Comparar exige dos ejecuciones terminadas del mismo escenario y del mismo propietario.

### Resistencia

- **ID421.** Reintentos y cortacircuitos son parámetros del perfil que llama a otro servicio, apagados por defecto. El total de intentos cabe en el tiempo de espera del generador. Solo se repiten lecturas y escrituras idempotentes.

### Comunidad

- **ID422.** Un Clone es una copia independiente del diseño: componentes, conexiones y carga. No copia ejecuciones, estrellas ni visibilidad, y no guarda relación con el original. De un diseño ajeno copia solo lo que enseña la vista pública. La copia se ve o no según el proyecto al que va.
- **ID423.** Se puede clonar lo propio y lo público. Ver un proyecto privado como administrador no da permiso para clonarlo.
- **ID424.** Una cuenta da como máximo una Star por proyecto y no puede dársela a los suyos. La gráfica se calcula con las fechas de las estrellas actuales. La tendencia cuenta las de los últimos 30 días.
- **ID425.** Estrellas y seguimientos se borran con la cuenta o el proyecto. Una cuenta desactivada o un proyecto privado no aparecen en listas ni filtros.

### Cuentas

- **ID426.** El correo se envía por SMTP estándar. La instalación incluye un buzón de pruebas; cambiar a un servicio real es solo configuración. Un fallo de correo no impide registrarse ni guardar.
- **ID427.** Los códigos tienen 6 cifras, valen 10 minutos, admiten 3 intentos y sirven una sola vez para un único fin. Se guardan como hash. Pedir otro invalida el anterior, no pone a cero los fallos acumulados y está limitado en frecuencia. Cambiar el correo o la contraseña anula los pendientes.
- **ID428.** Las respuestas de recuperación son iguales exista o no la cuenta. El registro sí dice que un correo está ocupado, como en la 0.1, porque entra directamente. Cambiar la contraseña cierra las demás sesiones (ADR 0032).
- **ID429.** Publicar, dar estrellas y seguir exigen un correo verificado. Lo ya publicado no se retira.
- **ID430.** La clave que firma las sesiones se genera una vez y se conserva entre reinicios. No aparece en logs, imágenes ni API. Revisa el ADR 0002.

### Interfaz

- **ID431.** Se conserva el estilo visual de `DESIGN.md`. Infrarrojo sigue reservado al fallo y a la acción que lo provoca.
- **ID432.** Cada bloque de pantallas empieza con varias opciones navegables; se implementa la elegida.

### Entrega

- **ID433.** Las migraciones se añaden sin tocar las aplicadas y se prueban sobre una base de datos de la 0.1.
- **ID434.** Las imágenes nuevas llevan versión y digest fijados y funcionan en `amd64` y `arm64`.
- **ID435.** La versión se publica con dos PR, como la 0.1: una fija `0.2.0` y otra prepara la siguiente.

## Testing Decisions

- **TD401.** Se prueba el comportamiento observable, no la implementación. Los puntos de entrada son los que ya existen: el navegador y la API pública. Solo se añade un sitio donde mirar: el buzón de pruebas.
- **TD402.** Cada funcionalidad tiene al menos una prueba de cada categoría: unitaria de servidor, integración servidor–base de datos, E2E de la API, unitaria de cliente, integración cliente–API real y E2E de interfaz.
- **TD403.** Fallos, latencia, CPU y carga se prueban con Docker real y se comprueba el efecto medido, no solo la respuesta de la API.
- **TD404.** Los códigos se leen del buzón de pruebas, como haría una persona. No hay ningún atajo de prueba en la API.
- **TD405.** Los plazos se prueban con un reloj controlado: duración de un fallo, margen de recuperación y caducidad de un código.
- **TD406.** El cálculo de impacto se prueba con grafos pequeños: cadena, rombo, balanceador con uno y con varios destinos, y caché.
- **TD407.** Casos que deben quedar demostrados: dos fallos a la vez sobre el mismo componente, `Stop` durante un fallo, reinicio del backend con un fallo activo, dos códigos usados a la vez y permisos de cuentas ajenas.
- **TD408.** Las pruebas con Docker no se lanzan en paralelo en una misma máquina.
- **TD409.** Se mantienen las puertas del 70 % de cobertura en backend y frontend.

### Matriz mínima por funcionalidad

Cada fila reúne las seis categorías. La columna de servidor incluye unitarias e integración con la base de datos; la de cliente, unitarias e integración con la API real.

| Funcionalidad | Issues | Servidor | E2E de la API | Cliente | E2E de interfaz |
| --- | --- | --- | --- | --- | --- |
| Carga continua y en marcha | P4-02, P4-10, P4-11 | Contratos sin duración, relevo y migración de escenarios | Superar el límite antiguo, parar, reanudar y pico real | Formulario, control de ritmo y tramos | Ver seguir la carga y lanzar un pico |
| Motor y eventos | P4-03, P4-04, P4-05 | Orden de guardado, avisos y revisión periódica | Datos tras reiniciar el componente y flujo completo de eventos | Reconexión y final del flujo | Parar y ver la reacción inmediata |
| Fallos en componentes | P4-06, P4-07, P4-09, P4-14 | Estados, un fallo por componente, plazos y margen | Parar, pausar y limitar CPU en Docker real; permisos | Controles, cuenta atrás y estados fallidos | Parar una base de datos y ver la recuperación |
| Latencia en conexiones | P4-12, P4-13 | Rutas del plan y un fallo por conexión | Retraso medido en cada protocolo | Selección de la conexión | Retrasar una conexión y ver quién va lento |
| Análisis de impacto | P4-08, P4-15 | Recorrido sobre grafos pequeños y resumen guardado | Impacto de una caída real e inesperada | Tres clases, datos ausentes y frase | Romper, recuperar y leer el resumen |
| Historial y comparación | P4-16, P4-17 | Diferencias entre snapshots y marcas tras la purga | Comparar dos ejecuciones y acceso ajeno | Marcas, tabla, gráfica y avisos | Rediseñar, repetir y comparar |
| Reintentos y cortacircuitos | P4-18, P4-19 | Reglas, esperas, estados y migración del contrato | Cadena real con y sin protección | Parámetros y estado visible | Romper el destino y comparar |
| Duplicar y clonar | P4-20, P4-21 | Copia completa o nada, y permisos | Copiar lo propio, lo público y lo prohibido | Destino, avisos y errores | Clonar un escenario público y ejecutarlo |
| Estrellas y seguimiento | P4-22, P4-23, P4-24 | Unicidad, borrados y ventana de 30 días | Dar, quitar, ordenar, filtrar y listas ajenas | Botones, gráfica y estados vacíos | Dar una estrella, seguir y encontrarlo en Discover |
| Correo, códigos y sesiones | P4-25, P4-26, P4-27, P4-28, P4-29, P4-30 | Caducidad, intentos, hash, un solo uso y clave guardada | Códigos leídos del buzón; respuestas uniformes; reinicio real | Campo de código, esperas y errores | Verificar, cambiar el correo y recuperar la contraseña |
| Ejemplos para romper | P4-31 | Carga repetible sin duplicados | Ejecutar y romper cada ejemplo | Descripciones | Seguir cada descripción |

## Out of Scope

- Laboratorios, puntuación, conceptos, profesor de IA y fallos programados: fase 5.
- Subida de iconos, variantes de fichas y cambio de memoria en marcha: descartados.
- Repensar Discover, métricas propias de PostgreSQL y Redis, y publicar ejecuciones: aplazados.
- Avisos o correos de actividad social y comentarios.
- Pérdida de paquetes, cortes de red y latencia variable.
- Kubernetes, despliegue continuo y escalado horizontal.

## Further Notes

- **Se puede recortar:** primero el cortacircuitos y después los reintentos. **No se puede recortar:** el análisis de impacto, que es el algoritmo avanzado del proyecto.
- **Riesgos sin comprobar:** el relevo de la carga y el coste de la pieza de latencia. Cada uno se comprueba con una prueba pequeña al empezar su issue.
- **Despliegue:** depende de disponer de una máquina. Su issue queda en espera y no bloquea la publicación.
- **Actualización desde la 0.1:** se prueba entera, con datos reales y vuelta atrás, en P4-32 (US455).
- **Cuentas de la 0.1:** muchas tienen correos inventados. La propuesta es darlas por verificadas; se decide en su issue.
- **Decisiones de producto que se toman en su issue:** si un pico de carga con duración protege el experimento como un fallo (P4-11), qué impacto se espera al subir la CPU (P4-14), qué pasa al clonar un componente desactivado (P4-20) y si las estrellas vuelven al publicar de nuevo (P4-22).

### Bloques y orden

| Bloque | Puede empezar | Contenido |
| --- | --- | --- |
| Motor, fallos, análisis y resistencia | Ya, en fila | Comparten el mismo código |
| Comunidad | Ya | Independiente del motor |
| Cuentas | Ya | Independiente del motor |
| Entrega | Al terminar los anteriores | Ejemplos, comprobación, documentación y release |

### Grill antes de cada issue

El detalle de un issue se cierra cuando se va a implementar, con el código de ese momento.

1. Se leen el issue, sus comentarios, esta spec y el código, y se comprueba si las dependencias ya terminadas han cambiado algo de lo que supone.
2. Se buscan los datos y se preguntan solo las decisiones, por rondas y con una recomendación. Se parte de «Before implementation, resolve» y se añaden los casos que el issue no cuenta y lo que convenga añadir o quitar.
3. Cuando no queda ninguna duda, se confirma el acuerdo y se actualizan el alcance, los criterios y las pruebas del issue, con un comentario que explica qué cambió y por qué.
4. Si la decisión cambia un término, un ADR, esta spec u otro issue, también se actualizan. El trabajo nuevo que no pertenece al issue va a uno propio.

Después empieza el diseño técnico. Un issue sin nada que decidir solo confirma su alcance. Las opciones navegables de las pantallas se preparan después del grill.

### Documentación y evidencia requerida

- **Presentación:** README, funcionalidades con capturas reales, lista detallada con su estado y un vídeo narrado de alrededor de un minuto, por tipo de usuario.
- **Uso:** instalación, buzón de correo, ejemplos y actualización desde la 0.1.
- **Desarrollo:** tecnologías, dominio, API, arquitectura, calidad, despliegue, versiones y datos de ejemplo.
- **Decisiones:** ADR nuevos y los que se revisan, glosario y arquitectura de ejecución.
- **Seguimiento:** `CHANGELOG`, registro de uso de IA cuando corresponda y fecha real de fin de la fase.
- **Se conservan como se escribieron:** objetivos, metodología, funcionalidades iniciales y análisis.

### Trazabilidad de la rúbrica

| Punto | Requisito | Issues | Evidencia |
| --- | --- | --- | --- |
| 1 | Funcionalidades intermedias | P4-01, P4-33 | Lista acordada y tabla de evidencias |
| 2.a | Despliegue fuera del entorno de desarrollo | P4-38 | En espera de una máquina |
| 2.b | HTTPS con certificado válido | P4-38 | En espera, con el anterior |
| 2.c | Despliegue documentado | P4-34, P4-38 | Guía de desarrollo, o motivo de la distribución local |
| 3.a | Seis tipos de prueba por funcionalidad | P4-33 | Cada issue y la revisión final |
| 3.b | Cobertura del 70 % | P4-33 | Puertas del CI en backend y frontend |
| 3.c | Calidad del código | P4-33 | SonarQube, formato y revisión |
| 4 | Versión 0.2.0 en todos los artefactos | P4-36 | Comparación de versiones y digests publicados |
| 5 | Documentación actualizada | P4-34, P4-35 | Documentos, capturas y vídeo |
| 6 | Release 0.2.0 publicada | P4-36 | Release, imágenes y Compose instalables |

Las cinco partes optativas no se aplican: *mutation score*, nube o PaaS, Kubernetes, despliegue continuo y escalado horizontal. P4-37 repasa la tabla sobre la versión publicada.

### Definición de terminado

Una funcionalidad está terminada cuando cumple su aceptación, tiene evidencia de las seis categorías, el CI está en verde, y su API, sus ADR, el glosario, el `CHANGELOG` y los recorridos de verificación afectados están al día.
