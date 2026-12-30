# Diseño de Infracture

Guía de marca de Infracture. Versión del 20 de octubre de 2026 con la identidad térmica, que sustituye a la inicial del 18 de octubre.

## Qué fija este documento y qué no

Este documento fija la **identidad** de Infracture: lo que debe ser igual en toda la aplicación para que se reconozca como un único producto. Son los colores y su significado, las familias tipográficas, las formas, el vocabulario de estados, la accesibilidad y el sistema de componentes. Todo lo que aparece aquí es obligatorio.

Este documento **no** fija la composición de las páginas: la estructura, la jerarquía, el layout, los tamaños de los títulos, el uso de imágenes o de recursos visuales. Cada página se diseña desde cero a partir de su trabajo y su contenido, siguiendo [Diseñar una página](#diseñar-una-página). Que una página ya diseñada use una estructura no la convierte en norma para las demás.

## Principios

1. **El fallo es el único momento llamativo.** La interfaz se comporta como una cámara térmica que vigila la arquitectura: en reposo todo está frío y neutro, y el calor (ámbar y después infrarrojo) aparece solo cuando algo se degrada o falla.
2. **El color solo indica estado.** El tipo de componente se reconoce por su icono y su nombre, nunca por un color propio. El único acento de la marca, Infrarrojo, es también el color del fallo: si algo es infrarrojo, se ha roto o lo vas a romper.
3. **La letra se fractura con el sistema.** Los titulares y lo que ha fallado usan la voz afilada de la tipografía; el resto de la interfaz, la voz roma.
4. **Texto llano.** Cada botón dice lo que hace, cada error explica cómo arreglarlo y cada estado vacío invita a actuar. Sin emoji ni textos de relleno.

Toda la interfaz está en inglés, pensada como una aplicación global. Las traducciones se decidirán más adelante.

## Logo

El símbolo son tres anillos que solo se sostienen si están los tres. Ninguno está enganchado a otro: si se rompe uno, los otros dos se sueltan. Es la pregunta que responde Infracture: qué pieza, al fallar, tira las demás.

- **Una sola tinta.** Claro sobre oscuro u oscuro sobre claro. Sin degradados, volumen ni brillos.
- **Proporción fija.** El grosor de la barra, el ancho y el largo exteriores de cada anillo guardan la relación 1 : 4 : 6. No se deforma, gira ni recorta. En grande, como en la cabecera del README, la separación entre piezas es algo menor.
- **El nombre va en la voz afilada** de Geologica, a la derecha del símbolo. Donde no cabe, el símbolo va solo.
- **16 px es el tamaño mínimo** del símbolo.

La aplicación lo dibuja con `components/logo.tsx`. El icono del navegador es el símbolo solo, sin fondo ni caja: `frontend/public/favicon.svg` cambia de tinta con el tema del navegador y `favicon.ico`, en gris, queda para los que no admiten SVG. La cabecera del README es `docs/images/infracture-logo.png`.

## Color

Los colores se definen como tokens con significado. Los componentes usan los tokens, nunca valores sueltos. El tema sigue la preferencia del sistema (`prefers-color-scheme`); no hay selector manual por ahora.

La paleta se diseñó en OKLCH. Los neutros llevan un sesgo violeta muy bajo (tono 285), el frío de una imagen térmica, en lugar del gris azulado habitual en herramientas técnicas. El claro recuerda a la cerámica: gris frío de fondo y superficies casi blancas. El oscuro es una noche térmica: casi negro con un punto violeta, sin llegar al negro puro para que el texto claro no produzca halo.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `ground` | `#EDEDF2` | `#0F0F19` | Fondo de la aplicación y del lienzo |
| `surface` | `#FBFBFD` | `#181823` | Paneles, nodos, métricas, campos |
| `surface-selected` | `#E2E2E9` | `#252532` | Opción activa dentro de un control, hover, nivel frío de la escala térmica |
| `ink` | `#1A1A23` | `#F3F3F7` | Texto principal e iconos |
| `ink-muted` | `#595A64` | `#A6A7B0` | Texto secundario, etiquetas, estado pausado |
| `connection` | `#858590` | `#62626F` | Conexiones del lienzo en reposo |
| `action` | `ink` | `ink` | Fondo del botón principal; su texto usa `surface` |
| `healthy-text` | `#007654` | `#6BD2A8` | Texto e iconos de estado sano |
| `recovering-text` | `#0A5AB5` | `#7DB4FF` | Texto, iconos y borde de estado recuperando |
| `degraded-text` | `#9A5A00` | `#FBC456` | Texto e iconos de estado degradado |
| `failed-text` | `#CA0F4D` | `#FF6C86` | Texto e iconos de fallo y error |
| `degraded-fill` | `#F9B73F` | `#F9B73F` | Relleno del nodo y la conexión degradados |
| `failed-fill` | `#E01757` | `#E01757` | Infrarrojo: relleno del nodo fallido, conexión rota y acción de inyectar un fallo |
| `on-degraded` | `#1A1A23` | `#1A1A23` | Texto e iconos sobre `degraded-fill` |
| `on-failed` | `#FFFFFF` | `#FFFFFF` | Texto e iconos sobre `failed-fill` |

Contraste medido con la fórmula de WCAG 2.2, sobre `ground` de cada tema (claro / oscuro):

| Par | Contraste |
| --- | --- |
| `ink` | 14,8:1 / 17,2:1 |
| `ink-muted` | 5,86:1 / 7,96:1 |
| `connection` (gráfico) | 3,13:1 / 3,17:1 |
| `healthy-text` | 4,84:1 / 10,4:1 |
| `recovering-text` | 5,73:1 / 8,93:1 |
| `degraded-text` | 4,69:1 / 11,9:1 |
| `failed-text` | 4,88:1 / 7,02:1 |
| `on-degraded` sobre `degraded-fill` | 9,76:1 |
| `on-failed` sobre `failed-fill` | 4,74:1 |

Reglas:

- La acción principal usa la tinta. Infrarrojo solo es el color de un botón cuando ese botón provoca un fallo ("Inject fault").
- Infrarrojo aparece solo en un fallo, en la acción que lo provoca y en momentos de marca (landing, página de error). Nunca como decoración.
- Ningún otro color intenso fuera de los estados: ni colores por tipo de componente, ni degradados decorativos, ni brillos de fondo.
- Ningún estado depende solo del color: siempre lleva icono y palabra.
- Las variantes de un color (hover, tinte, transparencia) se derivan con `color-mix(in oklch, …)`, como indica la skill good-css.

Dentro de estas reglas, cada página decide cómo usa la paleta: qué tono domina, si usa el tema oscuro en una zona (`.theme-dark`) o cómo separa sus superficies.

### Escala térmica

Escala ordinal para magnitudes en visualizaciones: mapas de calor de latencia o errores e historiales de ejecuciones. Se inspira en la paleta "ironbow" de las cámaras térmicas, pero su nivel más caliente es Infrarrojo, para que "lo más caliente" signifique siempre lo mismo que el fallo.

| Nivel | Claro | Oscuro |
| --- | --- | --- |
| 0, frío | `surface-selected` | `surface-selected` |
| 1 | `#B9B0D6` | `#33285A` |
| 2 | `#7444B4` | `#5A2C97` |
| 3 | `#B20D8F` | `#B20D8F` |
| 4, caliente | `#E01757` | `#E01757` |

- Solo para magnitudes, nunca para estados ni para decorar.
- Se usa por niveles, en celdas o barras, no como degradado continuo. La excepción son los edificios de Projects, donde el calor sube desde el suelo con la altura.
- El mapa de actividad de los perfiles termina en un magenta más vivo, sin llegar a Infrarrojo, porque un día con mucha actividad no es un fallo.
- Con una leyenda que diga qué es frío y qué es caliente, o con una altura que ya lo muestre.

## Tipografía

| Familia | Papel |
| --- | --- |
| Geologica | Familia única de titulares e interfaz. Variable en peso, Sharpness (`SHRP`) y Cursive (`CRSV`) |
| JetBrains Mono | Solo datos técnicos: tiempos, métricas, puertos, identificadores, etiquetas de conexión, configuración y logs |

Las dos tienen licencia OFL y se alojan en el propio proyecto con Fontsource (`@fontsource-variable/geologica/full.css`, que incluye todos los ejes, y `@fontsource-variable/jetbrains-mono`). No se añaden otras familias.

Geologica tiene dos voces:

- **Voz afilada**: `font-variation-settings: "SHRP" 100, "CRSV" 1`. Remates cortados en diagonal y `a` de un solo piso, como el logotipo. Se usa en titulares, frases de marca y el nombre de un componente que ha fallado.
- **Voz de interfaz**: `"SHRP" 0, "CRSV" 0`. Todo lo demás: títulos de panel, botones, etiquetas y textos.

Reglas:

- Las cifras de métricas y tiempos usan `font-variant-numeric: tabular-nums`.
- En JetBrains Mono se activa el cero con barra (`font-feature-settings: "zero"`) para distinguirlo de la O.
- 12 px es el tamaño mínimo de cualquier texto.
- Interletrado negativo solo a partir de 24 px. Nunca etiquetas en mayúsculas espaciadas.

Los tamaños, pesos e interletrados los decide cada página. Como referencia, las maquetas usan una escala de cuarta justa (×1,333) a partir de 15 px y pesos intermedios (560, 620, 680), posibles por ser una fuente variable. `app.css` ofrece utilidades ya usadas (`type-hero`, `type-display`, `type-page-title`, `type-title`, `type-metric`, `type-body`, `type-small`, `type-caption`) que se pueden reutilizar o no.

## Forma

Los radios forman parte de la identidad porque los comparten todos los componentes: 6 px en controles, 8 px en contenedores internos y 12 px en paneles, cards, diálogos y nodos. Sin formas de píldora.

Las superficies se separan por tono y por un borde de 1 px derivado de la tinta. Las sombras se reservan para lo que flota sobre la página: menús, popovers y diálogos.

Las conexiones del lienzo son trazos de 1,5 px en reposo y de 2,5 px cuando están degradadas o rotas.

El `outline` se reserva para el foco y la selección, para que nunca se confunda con un borde.

## Recursos gráficos

Dos recursos se repiten en la aplicación. Cada uno tiene su sitio, para que no cansen:

- **Puntos.** La trama del globo de la landing. Sirve para lo que tiene tamaño o duración: el calor que se extiende por el mapa y cae en columnas hacia la página, y la latencia. Los gráficos de latencia usan siempre el mismo componente, `heat-columns.tsx`: una columna de puntos por lectura, fría abajo y caliente arriba. Los colores salen de la escala térmica o del estado. El acceso y el registro usan ese mismo gráfico a pantalla completa, como un valle con el formulario en su parte fría: cada tecla lanza una onda y un intento fallido lo calienta.
- **Máquinas dibujadas.** Un dibujo por tipo de componente, allí donde el componente es el protagonista. El canvas, su lista de componentes, las portadas, Discover y la landing comparten las máquinas en volumen de `piece-drawings.ts`. En los paneles, la administración, los filtros y las ejecuciones se usa el icono, que se lee mejor en pequeño.

La **página de error** es una sala de servidores de noche en la que solo brilla la pantalla con el código del error. La lámpara del techo es el interruptor. No lleva barra de navegación: solo el logo y una única salida, una tecla como las del teclado de la escena, que también responde a Intro y se ilumina desde dentro cuando la luz está apagada. Se usa cuando el error deja la página sin nada que mostrar (`error-page.tsx`): no existe, es de otra cuenta, falta permiso, la sesión ha caducado o no ha podido cargarse. Si la página sigue en pie y solo falla una parte, como una lista, se usa `route-error-view.tsx`. Es la única imagen realista de la aplicación: dos renders de la misma sala, con la luz apagada y encendida.

La **grieta** del titular (`fractured-text.tsx`) se abre solo mientras algo está roto: una ciudad en la portada o un intento de acceso fallido.

La escala térmica no se repite en cada sección. La comparación final de la landing (`spare-comparison.tsx`) usa solo colores de estado y las mismas máquinas, cables y paquetes que los componentes. Cada barra es una petición: alta y clara si se respondió, corta y roja si falló.

Las últimas ejecuciones de un escenario son columnas de cuadrados, como el mapa de actividad de los perfiles: más altas cuanto más duraron y del color de su resultado. Los puntos se quedan en el globo, el enlace principal de la portada, el valle del acceso y las gráficas de calor. Botones, campos y demás líneas son macizos.

Una **ejecución** se ve como una película, en marcha o terminada. Todo cabe en una pantalla, sin tablas ni secciones plegadas:

- **El diseño es la pantalla.** Ocupa todo el sitio libre y cada máquina lleva su estado, su CPU y su memoria; cada cable, lo que pasa por él. El CPU y la memoria son una línea fina bajo su cifra: en tinta y, cuando pasan del 80 % de su límite, en ámbar.
- **Cada dato está en la cosa de la que habla**, y no se repite con una frase: lo que falla, en su máquina, su cable y su cifra; quién paró qué y cuándo, sobre la gráfica; el tiempo para recuperarse, en la barra, en lugar del que queda. Arriba solo sale un aviso de lo que el dibujo no puede enseñar, como una imagen que no se descargó.
- **Los mandos están abajo.** De quién se habla (el sistema entero, un componente o la carga), sus cifras y una sola gráfica, que dibuja la cifra pulsada. La gráfica es un área en tinta, con la escala en una línea discontinua y el ritmo pedido en otra. El rojo es solo para lo que falló y para el tiempo en que algo estuvo caído. Bajo ella va una tira con las fases: arranque, con carga y final.
- **Live es siempre el presente.** Su gráfica no se pulsa y sus eventos no llevan a ningún sitio. Volver atrás es cosa de Runs: allí el momento elegido manda en el dibujo, las cifras y la gráfica a la vez.
- **Cada cifra dice cuántos, y debajo, a qué ritmo.** Al elegir un componente salen todas sus medidas, también las que están a cero, en gris: «0 cache errors» también es una respuesta. El alto de los mandos no cambia al elegir otro, para que el dibujo no se mueva.
- **Un fallo se provoca sobre la máquina.** Al elegir un componente en Live, *Stop* sale en su propio marco, en rojo, y se convierte en *Start*. Solo hay un botón a la vista: si las máquinas son pequeñas, baja a los mandos, y uno parado conserva su *Start* aunque no esté elegido. La gráfica distingue lo que paró el usuario («You stopped…») de lo que se cayó solo.
- **Un solo panel lateral**, con los eventos y los logs en orden (*Events* en Live, *What happened* en Runs) o con la configuración del componente elegido (*Settings*). Es lo único que hay que abrir.

Lo que está en marcha (**Live**) y lo que ya terminó (**Runs**) son vistas distintas con la misma pantalla: solo la primera tiene *Stop run* y solo la segunda se reproduce. Un punto verde que late junto a **Live** avisa de que algo está corriendo. Lo que no hace falta durante la ejecución está en **Report**, dentro de Runs: las conclusiones en frases, totales, tabla de componentes, configuración, límites y última respuesta.

El arranque y la caída son los dos momentos con movimiento propio. Las máquinas están apagadas hasta que quedan sanas y entonces se encienden por columnas, en el orden en que viaja una petición. Una que cae se vuelve roja y sus cables se cortan. Al recorrer una ejecución terminada, los cambios son inmediatos.

La lista de **Projects** es texto con un solo dibujo: el proyecto señalado como una manzana de edificios, uno por escenario. Cada planta, con sus ventanas, es un componente, y el color sube con la altura: un edificio siempre tiene color, también antes de ejecutar nada. Solo cambia a rojo cuando la última ejecución de ese escenario falló, y entonces una línea bajo el dibujo lo dice con palabras. Caben 36 edificios; si hay más escenarios, otra línea dice cuántos hay en total. La lista no repite los demás resultados, porque ahí se viene a elegir qué abrir; están dentro del proyecto.

Los **perfiles**, el propio y el público, son la misma página: a un lado quién es y al otro lo que hace. Lo primero son hasta tres proyectos públicos fijados, con los diseños de Discover; son los mismos para el dueño y para quien lo visita, y la lista de debajo no los repite. Después va el año en un mapa de cuadrados, una columna por semana, más calientes cuanto más se creó y ejecutó ese día. El mapa lleva leyenda, una frase con el total y una lista por meses para los lectores de pantalla.

La landing cuenta una idea por sección, siempre con el mismo fondo, el mismo tipo de título y una sola cosa que mirar. Antes de añadir una sección, hay que decidir cuál quita.

La portada de un proyecto es una miniatura de su canvas: las mismas máquinas, nombres, conexiones y carga. Así cada proyecto se reconoce por lo que tiene dentro, no por un adorno que se repite.

### El canvas

- **El componente es la máquina, sin caja.** La forma dice el tipo. Debajo van el nombre, el tipo con su perfil y, como mucho, dos parámetros que alguien haya cambiado. Lo demás está en el inspector.
- **El volumen está en el objeto, no en el tablero.** Cada máquina es un sólido en proyección isométrica 2:1, con la cara de arriba clara, la izquierda media y la derecha oscura. El tablero, los cables y los textos siguen planos, así que colocar y conectar es igual de directo.
- **Una sola parte encendida por máquina**, en el color contrario al resto: la que explica qué hace. La unidad que atiende en el servicio, el brazo del worker con su mensaje, el disco de PostgreSQL, las claves en uso de Redis, los sobres de la cola y la salida elegida del balanceador.
- **Los cables siguen a los mensajes**, de izquierda a derecha: una cola va hacia el worker que la lee, aunque la conexión pertenezca al worker. Son tubos con los colores de las máquinas y acaban en un conector: recto por donde sale un mensaje y en punta por donde entra. Un puerto libre es un enchufe con sus dos patillas y su nombre al lado; al conectarlo, el cable sale del conector y las patillas y el nombre desaparecen. Un cable seleccionado o señalado se ilumina y enseña su nombre; uno roto queda cortado en rojo.
- **El tablero tiene un final y se ve.** Una línea fina marca su borde, ninguna pieza sale de él y lo de fuera queda apagado. Los diseños nacen en su centro, con sitio por los cuatro lados. El mapa enseña siempre el tablero entero, sus componentes y la parte que está en pantalla.
- **La carga son personas**, porque cada petición empieza en alguien que usa el sistema. Su frecuencia va debajo, donde los componentes llevan su tipo. Se mueve, se conecta y se borra como cualquier pieza, con un solo cable hacia quien recibe las peticiones.
- **Diseñar y observar son dos sitios.** El canvas solo enseña el diseño: las piezas en una fila que flota arriba, el zoom y el mapa abajo y, al elegir un componente o la carga, su configuración a la derecha. No lleva medidas, estados ni gráficas; durante una ejecución se queda en solo lectura y las medidas están en Live y Runs.
- **En Live y Runs solo se mueve lo que se ha medido.** Los trazos de un cable avanzan al ritmo de los contadores del componente. Sin lectura, el cable está quieto.

## Estados

Vocabulario común para nodos, conexiones, eventos y métricas:

| Estado | Color | Icono | Tratamiento en el lienzo |
| --- | --- | --- | --- |
| Sano | `healthy-text` | marca de verificación | Máquina en sus colores, con las luces en verde y sus piezas en marcha; conexión `connection` |
| Degradado | `degraded-fill` / `degraded-text` | triángulo de aviso | Aviso en `degraded-text` bajo la máquina; conexión `connection` |
| Fallo | `failed-fill` / `failed-text` | círculo con aspa | Máquina en los tonos de `failed-fill` y nombre en voz afilada; conexión discontinua en `failed-fill` |
| Recuperando | `recovering-text` | flecha circular | Máquina que late en opacidad; conexión `connection` |
| Pausado | `ink-muted` | pausa | Máquina en sus colores con texto `ink-muted`; sin color: un componente parado está frío |

Un elemento seleccionado lleva un `outline` de 2 px en `ink` separado 3 px.

## Accesibilidad e interacción

- Texto normal con contraste mínimo de 4,5:1 y texto grande (24 px o más) de 3:1, en ambos temas. Los gráficos necesarios para entender el contenido, como las conexiones, de 3:1.
- El foco siempre es visible: en los componentes de shadcn, su anillo con `--ring`; en lo propio, `:focus-visible` con `outline`.
- El movimiento solo explica un cambio causado por el usuario o por la ejecución. El cambio de temperatura de un nodo es el único momento orquestado (unos 400 ms, salida suave); las respuestas a acciones duran entre 120 y 200 ms. Se animan `transform`, `opacity` y colores, y siempre dentro de `prefers-reduced-motion: no-preference`. Con movimiento reducido, como mucho un cambio de opacidad.
- El hover solo en dispositivos con puntero (`@media (hover: hover) and (pointer: fine)`). Todo lo pulsable tiene estado `:active`.
- Toda página funciona a 375 px de ancho y con el texto ampliado.
- Los botones de icono llevan `aria-label`.

## Sistema de componentes

La interfaz se construye con **Tailwind CSS** y **shadcn/ui** como registro de componentes. Los controles habituales (botones, campos, selects, pestañas, diálogos, menús, avisos) son los de shadcn, aceptados con su diseño por defecto y personalizados solo mediante los tokens globales.

### Inicialización

Se ejecuta dentro de `frontend/`, con la plantilla de React Router ya detectada:

- **Base**: Base UI (`--base base`), la opción por defecto de shadcn. Radix solo si hay un motivo concreto.
- **Estilo**: `vega`. Sus controles usan `rounded-md` y sus cards `rounded-xl`, así que los radios de este documento se aplican sin tocar los componentes. `maia` se descartó porque usa formas de píldora.
- **Iconos**: Lucide (`lucide-react`).

### Tokens

Todo se define en `frontend/app/app.css`, el único archivo de estilos globales. Los valores se copian en hex tal como aparecen en este documento; las variantes se derivan con `color-mix(in oklch, …)`.

| Variable shadcn | Token |
| --- | --- |
| `--background` | `ground` |
| `--foreground`, `--card-foreground`, `--popover-foreground`, `--secondary-foreground`, `--accent-foreground` | `ink` |
| `--card`, `--popover`, `--secondary` | `surface` |
| `--muted` | `ground` |
| `--muted-foreground` | `ink-muted` |
| `--accent` | `surface-selected` |
| `--primary` | `action` |
| `--primary-foreground` | `surface` |
| `--destructive` | `failed-text` |
| `--ring` | `ink` |

Los tokens sin equivalente en shadcn (`connection`, `healthy-text`, `recovering-text`, `degraded-fill`, `degraded-text`, `failed-fill`, `on-degraded`, `on-failed` y los niveles `heat-1` a `heat-4` de la escala térmica) se declaran como variables propias y se registran en `@theme inline` (por ejemplo, `--color-failed-fill`), para usarlos como `bg-failed-fill`.

- **Modo oscuro**: cada token se define una sola vez con `light-dark(claro, oscuro)` y `:root` declara `color-scheme: light dark`. La clase `.theme-dark` fuerza el tema oscuro en una zona concreta. La variante `dark:` de Tailwind se activa con `@media (prefers-color-scheme: dark)` o dentro de `.theme-dark`, para que los componentes de shadcn también la respeten. Por ahora la aplicación se ve solo en oscuro: `<html>` lleva `.theme-dark` en `root.tsx`. Los valores claros se conservan; para volver a seguir al sistema basta con quitar esa clase y revisar antes las zonas que fuerzan el oscuro, porque el CSS compilado para navegadores antiguos resuelve `light-dark()` en `:root` y las ignora.
- **Radios**: se fijan uno a uno en `@theme inline`, sin derivarlos de `--radius`: `--radius-md: 6px` (elementos de menú), `--radius-lg: 6px` (botones, campos, pestañas) y `--radius-xl: 12px` (cards y diálogos). El resto se queda como lo trae shadcn.
- **Fuentes**: `--font-sans`, `--font-heading` y `--font-display` apuntan a Geologica y `--font-mono` a JetBrains Mono. La voz afilada la ponen la clase `font-display` y las utilidades de titular (`type-hero`, `type-headline`), que fijan sus `font-variation-settings` en un solo sitio; nunca se repiten los valores en cada componente. `font-mono` activa el cero con barra.
- **Escala tipográfica**: como utilidades `@utility type-*`, no como claves `--text-*`, para que no choquen con las clases de color.
- Foco como lo trae shadcn. El color de `--border` y `--input` se deriva de `ink` con `color-mix` (14 % y 24 % en claro, 10 % y 15 % en oscuro).

### Usar los componentes

- Se usan las variantes que ya existen (`variant`, `size`) antes que estilos propios. `className` se usa para layout.
- Si un componente se modifica, se editan sus variantes `cva` y se mantienen los nombres de variante.
- Las alturas de control cambian juntas: si cambia la del botón, también la de campos, selects, pestañas y toggles.
- Animaciones: primero las transiciones de CSS y las utilidades que shadcn ya trae. Una librería como Motion se añade solo cuando una interacción concreta lo necesite.

### Avisos

Un aviso es **una línea sin caja** junto a lo que ha fallado (`components/notice.tsx`): icono, qué ha pasado en `ink`, el motivo en `ink-muted` y la acción al lado, subrayada. El rojo queda en el icono.

- **Lienzo**: una franja bajo la barra superior que empuja el tablero hacia abajo y nunca lo tapa. Si el experimento falla, la máquina caída conserva el tratamiento de Fallo y su estado hasta que se cierra el aviso. Que el escenario sea de solo lectura no es un aviso, sino la etiqueta "Read-only" junto a su nombre.
- **Listas**: la línea ocupa el sitio de la lista y no repite el título de la página. Si solo falla la página siguiente, va junto al botón que la vuelve a pedir.
- **Datos caducados**: borrar datos antiguos es lo normal, así que se dice con texto `ink-muted`, sin icono.

### Formularios

Son comportamiento, no composición, y se aplican igual en todas las páginas:

- **Se abren al pedirlos**: una página que enseña algo, como el perfil o los ajustes, muestra el valor actual y un botón para cambiarlo. El formulario aparece al pulsarlo, en una ventana o en su sitio, y se cierra al guardar o cancelar.
- **Etiqueta visible** en cada campo, nunca solo el placeholder. Si el campo tiene una regla que no se adivina, una ayuda dice la regla real, por ejemplo "3 to 20 letters, numbers or underscores.". Si hay error, el error sustituye a la ayuda y explica cómo arreglarlo.
- **Límites**: cada campo lleva `maxLength` con el mismo límite que la entidad del backend. Las reglas complejas, como la política de contraseñas, solo las valida el servidor.
- **Contraseña**: siempre con botón para mostrarla u ocultarla (`InputGroup` de shadcn, con `aria-label` y `aria-pressed`).
- **Envío**: `<Form method="post">` de React Router, nunca un `<form>` sin método, que mandaría los campos en la URL. Mientras se envía, el botón principal se desactiva y muestra `Spinner` y un texto en gerundio ("Signing in…").
- **Acceso y registro**: los campos no llevan caja, solo una línea debajo. La del campo enfocado se hace más gruesa y blanca, y es su indicador de foco.
- **Error al enviar**: un aviso en una línea encima del botón que se acaba de pulsar; los campos no se mueven. Un error que pertenece a un campo va en ese campo.

## Diseñar una página

La composición de cada página se diseña desde cero:

1. Partir del trabajo de la página y de su contenido real: qué viene a hacer el usuario y qué tiene que ver primero.
2. Mirar como **referencia** el mock de la Fase 1 (`../infracture-ui-prototype`, capturas en `output/playwright/v2`) para pantallas, navegación, contenido y anatomía del nodo, y las [maquetas de la identidad térmica](#herramientas) para ver cómo se aplican color, tipografía y estados. Ninguno de los dos es una plantilla: su estructura se puede seguir, cambiar o descartar.
3. No copiar por defecto la estructura de otra página de Infracture. Si dos páginas acaban pareciéndose, que sea porque su trabajo es parecido.
4. Proponer la composición como prototipo antes de implementarla, usando las skills de diseño.
5. Comprobar que cumple este documento: color solo para estado, Infrarrojo solo para el fallo, familias, voces y radios, accesibilidad y componentes de shadcn.

## Decisiones abiertas

- Cuándo recuperar el modo claro, hoy desactivado en toda la aplicación, y si la landing y las páginas de acceso siguen siempre en oscuro.
- Uso del símbolo en momentos de marca, por ejemplo con uno de sus anillos en Infrarrojo.
- Presencia y forma del Lab Mentor (el mock usaba una mascota).

## Herramientas

- **frontend-design**: composición y dirección visual de cada página, incluida su lista de patrones genéricos que conviene evitar.
- **shadcn**: añadir, componer y adaptar componentes del registro.
- **good-css**: antes de escribir o revisar CSS.
- **Skills de Emil Kowalski**: componentes, interacción y movimiento (`animate`, `review-animations`); `break-ui` para probar cada pantalla con datos extremos.
- **taste-skill**: landing y páginas de presentación.
- **Ajustar la paleta**: [OKLCH Color Picker](https://oklch.com/) para retocar un token, [Harmonizer](https://evilmartians.com/opensource/harmonizer) y [Leonardo](https://leonardocolor.io/) para generar escalas con contraste constante. Tras cualquier cambio se vuelve a medir el contraste de la tabla de [Color](#color).
- Propuesta de la identidad térmica, con auditoría y referentes (privada): https://claude.ai/artifact/5yNnayNzeAB6Y3MAtKQizH
- Maquetas de pantallas con la identidad térmica, en claro y oscuro (privadas): https://claude.ai/artifact/NHDL3uHf4KC1pWaquru8Cx
