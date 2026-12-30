# Funcionalidades de Infracture 0.1

Este documento recoge las funcionalidades de la versión **0.1** agrupadas por tipo de usuario, acompañadas de capturas reales de la aplicación.

## 1. Usuario anónimo

Cualquier visitante puede conocer la aplicación y explorar arquitecturas publicadas en modo solo lectura, sin acceso a cuentas privadas, edición ni ejecución.

### Página de entrada (`/`)

Presenta qué hace Infracture mediante un escenario interactivo de ejemplo, un repaso a los seis tipos de componente disponibles y una comparativa visual del mismo fallo con y sin servicio de respaldo. Desde aquí se accede al registro (`/register`), al inicio de sesión (`/login`) y a la exploración pública (`/discover`).

![Página de entrada de Infracture](images/v0.1/01-landing.png)

### Exploración pública (`/discover` y `/discover/:id`)

Muestra únicamente proyectos publicados por cuentas activas. Un proyecto sin componentes en ninguno de sus escenarios solo aparece al buscarlo por texto, aunque sí se lista en el perfil de su autor.

Dispone de dos modos de consulta:
- **For you**, que recorre los diseños de uno en uno del más reciente al más antiguo y carga más al acercarse al final.
- **Search**, una lista con búsqueda por nombre y descripción del proyecto o por nombre de escenario, ordenación por fecha, nombre o carga, y paginación de 10 en 10 elementos (*More results*).

En ambos modos la bandeja superior filtra los proyectos que tienen algún escenario con los componentes elegidos (hasta cuatro bloques, admitiendo repeticiones) y guarda el filtro en la URL. Cada proyecto aparece una sola vez y dibuja el escenario que coincide —indicando su nombre cuando no es la portada—; sin filtros dibuja la portada o, si está vacía, el escenario con componentes más antiguo. Al abrir un proyecto (`/discover/:id`) se consultan su descripción, su autor y la tabla de escenarios con sus componentes, sin exponer datos privados.

![Exploración pública en Discover](images/v0.1/02-discover.png)

### Visor público de escenarios (`/discover/:projectId/scenarios/:scenarioId`)

Permite abrir cualquier escenario de un proyecto publicado y recorrer su grafo completo con zoom, desplazamiento y directorio de componentes. El inspector muestra el perfil, los parámetros, las conexiones y la carga en modo solo lectura, sin controles de edición ni ejecución.

![Visor público solo lectura de un escenario](images/v0.1/03-public-scenario.png)

### Perfiles públicos (`/users/:username`) y páginas de error

Cada perfil público muestra el nombre visible, el nombre de usuario, el avatar y la biografía (si existen), hasta tres proyectos fijados, el mapa de actividad del último año y el resto de proyectos publicados paginados, cada uno con el diseño de su portada (o del escenario que coincide con una búsqueda cuando la portada está vacía). La actividad pública solo contabiliza proyectos, escenarios y ejecuciones por día (en UTC) pertenecientes a proyectos públicos en ese momento, sin exponer horas, nombres ni resultados.

Las rutas inexistentes, los recursos privados o sin permiso y los fallos del servidor muestran páginas de error coherentes (`404`, `403`, `500`) integradas en el estilo de la aplicación.

![Perfil público con proyectos fijados y mapa de actividad](images/v0.1/04-public-profile.png)

## 2. Usuario registrado

Al registrarse (`/register`, con acceso automático) o iniciar sesión (`/login`), el usuario dispone de una sesión renovable mediante cookies seguras y protección CSRF, con validación de campos al escribir.

### Perfil, actividad y ajustes de cuenta (`/account` y `/account/settings`)

- En `/account` se consultan el perfil propio, los recuentos de proyectos y ejecuciones, los hasta tres proyectos públicos fijados en el orden elegido (si un proyecto vuelve a ser privado se desfija) y el mapa de actividad del último año en la zona horaria del navegador. Desde aquí se editan el nombre visible, el nombre de usuario, una biografía de hasta 160 caracteres y la foto de perfil (PNG, JPEG o WebP con recorte circular, o su retirada).
- En `/account/settings` se cambian el correo o la contraseña (cerrando el resto de sesiones activas), se cierra sesión y se permite eliminar definitivamente la cuenta confirmando la contraseña. Si hay un experimento en marcha se detiene primero; el único administrador está protegido frente a la eliminación.

![Perfil propio del usuario registrado](images/v0.1/05-account-profile.png)

### Gestión de proyectos y portadas (`/projects`)

Cada cuenta crea, edita y organiza sus proyectos (privados por defecto) y sus escenarios. `/projects` ordena los proyectos por último uso indicando cuántos escenarios tiene cada uno y, a partir de siete proyectos, ofrece búsqueda por proyecto o escenario. Al señalar un proyecto se dibuja a la derecha como una manzana de edificios isométricos: un edificio por escenario (hasta 36, avisando si hay más), más alto cuantos más componentes contiene y rojo si su última ejecución falló.

La página de un proyecto lista sus escenarios en orden de creación con sus componentes y el resultado de sus últimas ejecuciones. La portada SVG se genera automáticamente al guardar el escenario elegido como portada (con respaldo al logotipo si está vacío). El propietario puede publicar o retirar un proyecto de `/discover` cuando quiera y eliminar proyectos o escenarios de forma definitiva.

![Lista de proyectos y manzana isométrica de escenarios](images/v0.1/06-projects.png)

### Editor visual de escenarios (`Design`)

El lienzo ocupa todo el ancho y se dedica exclusivamente al diseño. Las piezas se añaden desde la barra superior (clic o arrastre) con seis tipos de componente dibujados como máquinas isométricas y diez perfiles ejecutables:
- `HTTP Service`: `STATELESS`, `DATABASE_CRUD`, `CACHE_ASIDE`, `QUEUE_PRODUCER` y `DOWNSTREAM_HTTP`.
- `Load Balancer`: `ROUND_ROBIN` y `LEAST_CONNECTIONS` (HAProxy con comprobaciones activas de salud).
- `Worker`: `CONSUMER` (consumo de tareas de RabbitMQ con reintentos acotados y almacenamiento opcional de resultados en PostgreSQL o Redis).
- `PostgreSQL` y `RabbitMQ`: instancias temporales con volumen propio por ejecución (conservan datos si se reinician y se borran al terminar); `Redis`: caché temporal en memoria.

La carga reproducible (`CONSTANT_HTTP`, `REPEATED_READ`, `WEIGHTED_CRUD` o `TASK_PRODUCER`) se coloca, mueve, conecta y elimina sobre el lienzo como una pieza más y guarda su posición con el diseño. El editor admite hasta 50 componentes en borrador (con cuota ejecutable de 12 por defecto), marca los límites del tablero junto a un minimapa, conserva un borrador local aislado por cuenta y detecta conflictos si otra pestaña guarda antes. El panel de incidencias distingue errores bloqueantes de avisos informativos y lleva directamente al componente afectado.

![Editor visual de escenarios Design](images/v0.1/07-scenario-design.png)

### Ejecución real y observación en vivo (`Live`)

Al pulsar **Run**, la aplicación guarda los cambios pendientes, valida la revisión exacta, reserva el turno único de ejecución local y levanta los contenedores del experimento en una red Docker aislada.

Mientras el experimento está en marcha se abre la pestaña **Live**, que se ve de un vistazo y sin abrir nada:

- **El diseño en funcionamiento** ocupa la pantalla: el estado, la CPU y la memoria de cada componente y lo que pasa por cada conexión. Las peticiones que fallan se ven en rojo.
- **Los mandos de abajo** enseñan las cifras de todo el sistema y una gráfica. Al pulsar una cifra se dibuja esa cifra.
- **Al pulsar un componente** sale todo lo que se mide de él, también lo que está a cero: aciertos y fallos de caché, consultas, tareas publicadas, completadas, reintentadas y fallidas, mensajes en cola, lo enviado a cada servicio y si el balanceador lo ha sacado, CPU y memoria. **Settings** abre su configuración, sus límites y su imagen.

**Live** enseña siempre el presente; para volver atrás está **Runs**.

Durante la ejecución se puede **parar un componente de golpe**, como si se cayera, y volver a arrancarlo con los mismos datos: al elegirlo, su marco enseña **Stop** y después **Start**. La máquina se vuelve roja, se ve a quién más afecta y la gráfica marca el tramo. Al arrancarlo hay un minuto para que todo vuelva a estar sano: la barra dice **Recovering** y cuánto queda.

**Events** abre a un lado los eventos y los logs (sin contraseñas ni tokens) de todo el sistema o del componente elegido. En la barra están la cuenta atrás hasta el límite automático de 30 minutos y el botón **Stop run**. Las métricas se leen cada 5 segundos.

Mientras corre el experimento, **Design** pasa a solo lectura. Al pulsar **Stop run** (o **Stop** en Design) se detiene primero la carga y se limpian los contenedores, la red y los volúmenes del experimento; la vista pasa automáticamente a **Runs**. Si el backend se reinicia en mitad de una ejecución, al volver la marca como interrumpida sin reanudarla y limpia los recursos pendientes.

![Vista Live con tráfico, gráfica y medidas en tiempo real](images/v0.1/08-scenario-live.png)

### Ejecuciones terminadas (`Runs`)

Cada escenario reúne sus ejecuciones terminadas en la pestaña **Runs**, abriendo la más reciente. Desde la barra se pasa a la anterior o a la siguiente, y una lista plegable reúne el historial por días (10 por página con *More results* y filtro para ver solo las fallidas) con el resultado real y la duración.

Una ejecución terminada tiene dos vistas. **Replay** es la misma pantalla que **Live**, pero se recorre como un vídeo con **Play**, pausa y velocidades de 1× a 60×, o moviendo el cursor sobre la gráfica. Si algo cayó, *Watch the failure* reproduce ese momento a velocidad real desde diez segundos antes. **What happened** ordena los eventos y los logs, y pulsar uno lleva a su momento. **Report** reúne lo que se consulta con calma: las conclusiones en pocas frases, los totales de la carga, una tabla que compara los componentes y, de cada uno, todas sus medidas, su configuración, sus límites y su última respuesta.

El diseño, la carga y su resumen se conservan indefinidamente; los logs se retienen 7 días y los eventos y métricas 30 días por defecto, distinguiendo siempre dato caducado, cero real y ausencia de lectura.

![Vista Runs con resumen, reproductor y medidas de la ejecución](images/v0.1/09-scenario-runs.png)

## 3. Administrador

La cuenta de administrador inicial se configura en el primer arranque y dispone de tres vistas exclusivas bajo `/admin/*`.

### Administración de cuentas (`/admin/accounts`)

Listado paginado con búsqueda, filtros y ordenación. Permite editar únicamente el nombre visible y retirar el avatar de una cuenta (correo, nombre de usuario, contraseña y rol quedan protegidos), desactivar o reactivar cuentas ordinarias de forma reversible —cerrando sesiones, ocultando su contenido público y deteniendo experimentos activos— y eliminar cuentas definitivamente, protegiendo siempre al único administrador.

![Panel de administración de cuentas](images/v0.1/10-admin-accounts.png)

### Moderación de proyectos (`/admin/projects`)

Consulta paginada con búsqueda y filtros de proyectos públicos y privados e inspección en solo lectura de los grafos de sus escenarios. Permite despublicar proyectos públicos y eliminar definitivamente proyectos o escenarios, sin editar diseños ajenos ni acceder a ejecuciones o historiales de otros usuarios.

![Panel de administración de proyectos](images/v0.1/11-admin-projects.png)

### Administración del catálogo (`/admin/catalogue`)

Muestra las seis plantillas del sistema, permite cambiar su nombre visible y activarlas o desactivarlas de forma reversible. Desactivar una plantilla impide añadir nodos nuevos de ese tipo y lanzar nuevas ejecuciones que la utilicen, manteniendo visibles los escenarios guardados, las vistas públicas y el historial previo.

![Panel de administración del catálogo de componentes](images/v0.1/12-admin-catalogue.png)
