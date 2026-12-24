# Buscar una serie vendida — Diseño

## Intención y por qué

Entra un cliente con un aparato en la mano y el número de serie grabado en
la chapita. La pregunta es siempre la misma: **¿esto salió de acá?** Y si
salió: cuándo, a quién, en qué venta — para saber si le corresponde
garantía y contra qué documento reclamarla.

Hoy no hay forma de contestarla. El listado de series de un producto solo
muestra las que están `EN_STOCK` en un depósito; cuando una unidad se
vende, desaparece de la pantalla y no reaparece en ningún lado.

Esto estaba previsto. La spec de trazabilidad del 17/10
(`2026-10-17-numeros-serie-trazabilidad-design.md`) lo dejó explícitamente
afuera: *"buscar «¿a quién le vendimos la serie X?» para garantías y
servicio técnico — esa búsqueda queda fuera de este proyecto; este
proyecto solo deja los datos registrados para que exista."* Este es ese
proyecto aparte.

Pero el dato no está quedando registrado como aquella spec asumía, y esa
es la mitad grande de este trabajo. Medido sobre la base del usuario el
24/12/2026:

| | |
|---|---|
| Unidades en stock | 2.880 |
| Unidades con número de serie cargado | 671 (23%) |
| Ventas vivas (no anuladas) | 519 |
| Series marcadas `VENDIDA` | **1** |
| Líneas de venta con serie escrita como texto | 3 |

Una serie queda marcada como vendida únicamente si al **crear** la venta
se la elige del selector, de una lista de unidades ya cargadas en el
inventario. Si se escribe después, desde el detalle de la venta, se guarda
como texto en `venta_detalle.numero_serie` y la unidad **sigue figurando
en stock**. Por eso hay 3 líneas con serie escrita y una sola unidad
realmente dada de baja.

Una pantalla de búsqueda sobre este dato contestaría "no lo encuentro"
casi siempre. Así que el proyecto son dos piezas: **que la salida quede
registrada** y **un lugar donde consultarla**.

## Alcance

Tres flujos, sobre lo que ya existe:

1. **Carrito de ventas** (`VentaForm.jsx`): además de tildar series de la
   lista, se puede **escribir** un número nuevo. Lo escrito crea la unidad
   en el inventario y la marca vendida con esa venta.
2. **Detalle de una venta ya guardada** (`VentaDetalle.jsx`): completar
   series después, varias por línea, partiendo la línea igual que ya hace
   el sistema al crear la venta.
3. **Pantalla de búsqueda** por número de serie, en Inventario.

## Goals

- Con un número en la mano, en una pantalla, saber si esa unidad se vendió,
  cuándo, a qué cliente y en qué venta — o dónde está si no se vendió.
- Que cargar la serie al vender sea **el camino de menor esfuerzo**: el
  aparato está ahí y el vendedor tiene la chapita delante. Es el momento
  más barato para capturar el dato, y si no se captura ahí no se captura
  nunca.
- Que una serie escrita a mano sea una **unidad real** del inventario, no
  texto suelto: si no, no hay nada que buscar después.
- Que una línea de venta de cantidad N pueda registrar hasta N series,
  tanto al crear la venta como después.
- Que nada de lo que hoy se imprime cambie: factura, PDF, etiquetas e
  impresora térmica siguen saliendo igual.

## Non-goals

- **Recuperar lo vendido antes.** Decisión explícita del usuario: *"de acá
  en adelante nomás"*. No se migra, no se adivina, no se pide cargar nada
  retroactivo. Una serie de un aparato vendido el año pasado va a contestar
  "no lo encuentro", y está bien.
- **Enganchar Servicio Técnico** (tipear la serie al abrir un caso y que
  traiga producto, cliente y venta). Tiene sentido y es el lugar donde el
  aparato realmente aparece, pero hoy no hay ni un caso cargado en el
  sistema: se decide después, cuando el buscador esté en uso. El campo
  `numero_serie` de `servicios_tecnicos` se queda como está, texto libre
  sin conexión con el inventario.
- **Devoluciones.** Una devolución se registra por producto y cantidad, no
  por unidad: el sistema no sabe cuál de las unidades volvió, así que no
  puede devolver una serie puntual al stock. La serie devuelta queda
  `VENDIDA`. Para que esto no engañe a quien consulta, el resultado de la
  búsqueda avisa si esa venta tiene una devolución registrada — ver Flujo 3.
- **Un flag "este producto maneja número de serie"** por producto. Sigue
  siendo universal y opcional, como decidió la spec del 17/10.
- Reportes o tableros nuevos sobre series.
- Carga masiva de series por Excel.

## Anti-goals

- **Que cargar la serie bloquee una venta.** Viene de la spec del 17/10 y
  sigue vigente: *"que cargar una serie se sienta obligatorio o bloquee una
  venta/transferencia cuando el vendedor tiene apuro"*. Elegir o escribir
  una serie es opcional en todos los flujos; una venta sin ninguna serie
  se guarda exactamente como hoy.
- Que el total de una venta cambie porque el sistema partió una línea.
- Que una unidad quede contada dos veces: vendida en el documento y
  disponible en el inventario al mismo tiempo.

## Restricciones

- `compra_detalle_series` ya es la tabla central de unidades y ya tiene
  `id_venta_detalle`, `estado` (`EN_STOCK`/`EN_TRANSITO`/`VENDIDA`) y
  `origen` (`COMPRA`/`MANUAL`). No hace falta inventar un modelo nuevo.
- Hay un `UNIQUE (id_producto, numero_serie)`. El mismo número puede
  repetirse entre productos distintos, no dentro de un producto.
- No hay índice sobre `numero_serie` solo. El índice único empieza por
  `id_producto`, así que no sirve para buscar por número a secas.
- **`venta_detalle.numero_serie` es `varchar(80)`, pero
  `compra_detalle_series.numero_serie` es `varchar(100)`.** Mientras cada
  fila guardaba una sola serie eso no molestaba. Listando varias separadas
  por coma, se desborda: el número más largo hoy tiene 27 caracteres, así
  que con tres ya se pasa. La migración tiene que ensanchar esa columna.
- Anular una venta y editar un borrador **ya devuelven** las series al
  stock (`ventas.Controller.js` líneas 839 y 1264, vía
  `productoSeries.revertirVenta`). Eso funciona y hay que no romperlo.
- `PUT /ventas/detalle/:id_detalle/serie` corre con permiso
  `crear ventas` o `editar_borrador ventas`. Un vendedor los tiene. El
  endpoint de crear series de un producto
  (`POST /productos/:id/series`) exige `editar productos`, que un vendedor
  **no** tiene: por eso la creación de la serie escrita a mano tiene que
  pasar por el endpoint de ventas, no por el de productos.
- Las devoluciones (`devolucion_venta_detalle`) apuntan al producto, no a
  la línea de venta. Partir una línea no rompe una devolución ya
  registrada — verificado contra las claves foráneas de la base.

## Aproximaciones consideradas

**Solo el buscador, sobre el dato que ya existe.** Una pantalla y una
consulta; la más barata con diferencia. Descartada: con 671 series
cargadas de 2.880 unidades y una sola venta registrando cuál salió, el
buscador contestaría "no lo encuentro" casi siempre. Resuelve la pantalla,
no el problema.

**Obligar a cargar la serie para poder vender.** Garantizaría el dato.
Descartada porque contradice un anti-goal que el usuario ya había fijado
en la spec del 17/10 y que confirmó al revisarlo acá.

**A — Capturar al vender, y buscar.** Campo para escribir series en el
carrito, que crea la unidad y la marca vendida, más la pantalla de
búsqueda.

**B — A, más completar después.** Igual que A, y además el "+ agregar
serie" del detalle de la venta acepta varias series en una línea de
cantidad > 1, partiendo la línea como ya hace el sistema al crear la
venta.

**El usuario eligió B.** El agregado sobre A es chico — es el mismo código
del carrito apuntado a una venta que ya existe — y sin él cada venta hecha
con apuro queda sin dato para siempre, que es exactamente el caso que
originó esta conversación (una línea de 2 cocinas con una sola casilla de
serie, en una venta ya pagada).

## Flujo 1 — Escribir una serie nueva en el carrito

En `VentaForm.jsx`, el bloque `SeriesSelector` de cada línea ya tiene el
botón "Elegir series", que abre la lista de unidades `EN_STOCK` en el
depósito desde el que se vende. Cuando el producto no tiene ninguna
cargada, esa lista muestra "Sin series disponibles en este depósito" y no
hay nada que hacer.

Gana un campo de texto con un botón Agregar, al lado de la lista, con el
mismo patrón que ya se construyó para transferencias en borrador: se
escribe el número, se agrega, el campo queda vacío listo para el
siguiente, y el número agregado aparece tildado abajo. Enter agrega. El
campo se deshabilita cuando ya hay una serie por cada unidad de la línea.

Lo escrito se guarda en la selección de la línea igual que si se hubiera
tildado de la lista. Al confirmar la venta, esa unidad **se crea** en
`compra_detalle_series` con `origen = 'MANUAL'`, el producto y el depósito
de la venta, y queda `VENDIDA` ligada a su línea — todo dentro de la misma
transacción que crea la venta, para que no exista nunca una unidad creada
cuya venta falló.

El partido de la línea ya existe y no cambia: cuatro abrazaderas con
cuatro números se guardan como cuatro filas de cantidad 1, cada una con su
`numero_serie`, prorrateando bono y comisión
(`insertarLineaVentaConSeries`). El total de la venta no se mueve.

**Si el número ya existe como unidad de ese producto**, el sistema no
rechaza a ciegas: mira dónde está esa unidad. El caso más común en el
mostrador es que el vendedor tipee en vez de buscar en la lista, y la
unidad esté justo ahí.

- `EN_STOCK` en el depósito de esta venta → se engancha, igual que si la
  hubiera tildado de la lista. Es lo que quiso hacer.
- `EN_STOCK` en otro depósito → error: ese aparato no está acá.
- `EN_TRANSITO` → error: esa unidad está viajando.
- `VENDIDA` en otra venta → error duro, y además una señal de que algo se
  contó dos veces. El mensaje nombra la venta.

Ninguno de esos errores cierra el campo ni pierde lo ya cargado. Repetir
el número en **otro producto** es válido y no se toca: el índice único es
por producto más número.

La foto opcional por serie sigue funcionando igual que hoy.

## Flujo 2 — Completar las series después de la venta

En `VentaDetalle.jsx`, el "+ agregar serie" de cada línea hoy abre una
sola casilla de texto y, si se elige una serie del inventario, el servidor
la rechaza cuando la cantidad de la línea no es exactamente 1
(`ventas.Controller.js:1871`). El rechazo tiene razón de ser: marcar una
unidad como vendida contra una línea de 2 no corresponde a ninguna unidad
física concreta.

**La línea no se parte.** Una línea de cantidad 2 acepta dos series
colgadas de ella: `compra_detalle_series.id_venta_detalle` ya es de muchos
a uno, así que dos unidades pueden apuntar a la misma fila sin ningún
cambio de modelo. El texto de `venta_detalle.numero_serie` pasa a listar
las dos separadas por coma — que es exactamente lo que ya hace el carrito
hoy cuando se tildan varias (`VentaForm.jsx:236`).

El usuario lo decidió así al revisar el diseño, sobre la alternativa de
partir la línea como se hace al crear la venta. La razón es la
reimpresión: una venta emitida ya tiene un papel en manos del cliente, y
partir la línea haría que la factura reimpresa mostrara dos renglones
donde el papel muestra uno. Colgando las dos series de la misma fila, el
documento conserva su forma: el renglón dice `S/N: SN-001, SN-002`. De
yapa, no hay que prorratear bono ni comisión, porque la fila no se divide.

**Asimetría conocida, y por qué se deja:** al *crear* una venta eligiendo
varias series, el sistema sigue partiendo la línea como hace hoy
(`insertarLineaVentaConSeries`). No se unifica. Ese código funciona, cada
unidad queda con su propia fila y su propia foto, y en ese momento no hay
ningún papel previo que contradecir — el comprobante se imprime después.
Cambiarlo sería tocar lo que ya anda para ganar una coherencia que nadie
va a notar.

La pantalla pasa a ofrecer, por línea, hasta tantas series como unidades
tenga, tanto escritas a mano como elegidas de la lista del depósito de esa
venta — y, como en transferencias, un botón para quitar una serie mal
cargada.

**Al quitar una serie**, el sistema hace una de dos cosas según de dónde
salió esa unidad, igual que ya resuelve el caso en compras y
transferencias:

- Si vino de una **compra**, vuelve a `EN_STOCK` en el depósito de la
  venta: es una unidad física real que no se vendió.
- Si fue **escrita a mano en el acto de vender** (`origen = 'MANUAL'`, sin
  compra detrás), se **borra**. Esa unidad nunca estuvo en stock, y
  devolverla crearía una unidad fantasma — justo el anti-goal de contar
  dos veces. Borrarla además libera el número para reescribirlo bien.

Esto vale en cualquier estado de venta vivo, **incluido `BORRADOR`**. En
una venta `ANULADA` o `DEVUELTA` se sigue rechazando, por lo que ya dice
el código hoy: la unidad quedaría vendida contra una venta muerta y
`anularVenta` no vuelve a correr para liberarla.

En `BORRADOR` hay un cruce con la edición del carrito que conviene tener
presente: al guardar un borrador, `updateVenta` libera todas las series,
borra las filas de `venta_detalle` y las reconstruye desde lo que manda el
formulario. Eso ya está contemplado — `SeriesSelector` carga las series de
un borrador ya marcadas y las muestra tildadas, de modo que al guardar se
reenvían. Lo que se escriba desde el detalle de un borrador tiene que
aparecer tildado al volver a editarlo, igual que lo elegido de la lista.

**Permiso:** el mismo que hoy, `crear ventas` o `editar_borrador ventas`.
Decidido por el usuario al revisar el diseño, con esta razón: es el
vendedor quien tiene el aparato delante, y pedir un supervisor significa
en los hechos que el dato se carga casi nunca, que es el problema que el
proyecto viene a resolver. Queda registrado en la auditoría quién cargó o
quitó cada serie.

## Flujo 3 — Buscar por número de serie

Pantalla nueva en Inventario, al lado de Stock y Kardex. Una casilla,
se pega o tipea el número, y el resultado:

```
Buscar número de serie:  [ SN-48812-X        ]  🔍

  REFRIGERADOR DAEWOO DBCD-118 · INOX
  VENDIDA   21/12/2026 · hace 3 días
  Cliente     Abel Fernando Flores
  Venta       VEN-202612-0001  ·  Bs 4.100,00     [ver venta →]
  Vendedor    DAVID R.J.
  Salió de    depósito URK
```

Las otras respuestas posibles:

- **En stock**: producto, depósito donde está, y de qué compra vino si vino
  de una.
- **En tránsito**: entre qué depósitos, y en qué transferencia.
- **Vendida, con devolución registrada en esa venta**: lo mismo que arriba
  más un aviso de que esa venta tiene una devolución — el sistema no sabe
  si volvió justo esta unidad, y decirlo es más honesto que callarlo. Se
  avisa por devoluciones `APROBADA` y `PENDIENTE`, con textos distintos
  ("tiene una devolución aprobada" / "tiene una devolución pendiente de
  aprobar"). Una `RECHAZADA` no se menciona: no cambia nada y sería ruido.
- **No encontrada**: dicho de manera que no parezca una falla del sistema.
  Durante bastante tiempo va a ser la respuesta más común, porque el 77%
  del stock todavía no tiene serie cargada. El texto tiene que dejar claro
  que el número puede no estar cargado todavía, no que el aparato no sea de
  ellos.

Mismo número en más de un producto: la pantalla lista los que haya en vez
de elegir uno.

La búsqueda es por número exacto primero; si no hay resultado exacto, cae
a "contiene" — las chapitas son largas y se tipean mal.

**Alcance y qué ve cada quien.** Decidido por el usuario al revisar el
diseño:

- La búsqueda recorre **todas las sucursales y depósitos**, sin el filtro
  por sucursal que el permiso `ver` sobre `inventario` aplica hoy en
  Stock. Si lo heredara, un aparato vendido por otra sucursal contestaría
  "no lo encuentro" — un resultado engañoso, y justo el caso que el
  proyecto quiere resolver.
- El bloque de la venta —cliente, vendedor y monto— se muestra solo a
  quien además puede ver ventas. A quien solo tiene permiso de inventario
  le dice que está vendida, con la fecha y el número de venta, sin los
  datos comerciales. Esto es deliberado: el permiso de inventario hoy no
  habilita a ver clientes ni montos, y el buscador no debería ser la
  puerta de atrás para eso.

**La búsqueda mira solo las unidades del inventario**
(`compra_detalle_series`), no el texto suelto de
`venta_detalle.numero_serie`. Hay 3 líneas viejas con serie escrita como
texto y sin unidad detrás; encontrarlas sería posible, pero sería un
resultado de segunda clase, con menos datos y otro formato, para un puñado
de casos — y contradice el "de acá en adelante nomás". Las ventas que se
carguen entre hoy y el día del deploy caen en la misma bolsa.

## Decisiones que tomó el usuario al revisar el diseño

Un revisor leyó este documento con ojos de "yo tengo que construirlo" y
devolvió siete preguntas. Tres las contestó el usuario:

1. **Las series de una venta emitida se cuelgan de la misma línea, no se
   parte la línea** — para que la factura reimpresa conserve la forma del
   papel que el cliente ya tiene. Ver Flujo 2.
2. **Completar una serie en una venta cerrada lo puede hacer cualquier
   vendedor**, con el permiso que ese botón ya usa hoy. Ver Flujo 2.
3. **El buscador recorre todas las sucursales, y los datos comerciales de
   la venta se muestran según el permiso de ventas.** Ver Flujo 3.

Las otras cuatro las resolví yo y están marcadas abajo.

## Decisiones que tomé yo (a confirmar al revisar)

- **Dónde vive el buscador**: pantalla propia en Inventario. La alternativa
  era meterlo en el detalle de producto, pero para buscar ahí ya hay que
  saber de qué producto es el aparato, que es justo lo que no se sabe.
- **Permiso**: el mismo que Stock (`ver` sobre `inventario`, o
  `ver_todos_depositos`). No se crea un permiso nuevo: quien puede ver el
  stock puede consultar una unidad.
- **Una serie escrita a mano se crea como unidad del inventario**, no se
  queda como texto. Sin esto no hay nada que buscar después, que es el
  punto del proyecto.
- **Índice nuevo sobre `numero_serie`** en `compra_detalle_series`, en una
  migración. Hoy no existe y el índice único no sirve para buscar por
  número solo. Son 671 filas, así que no es un problema de velocidad
  todavía, pero sí lo será. La misma migración ensancha
  `venta_detalle.numero_serie` de 80 a 255 caracteres, por lo de la lista
  separada por coma.
- **Un número tipeado que ya existe y está en stock en este depósito se
  engancha en vez de dar error.** Es lo que el vendedor quiso hacer;
  obligarlo a cerrar el campo e ir a la lista para lograr lo mismo es
  fricción sin motivo. Los demás casos sí son errores, cada uno con su
  mensaje. Ver Flujo 1.
- **Quitar una serie escrita a mano la borra; quitar una que vino de una
  compra la devuelve al stock.** Mismo criterio que ya usan compras y
  transferencias. Ver Flujo 2.
- **La búsqueda no mira el texto viejo de `venta_detalle.numero_serie`.**
  Ver Flujo 3.
- **El aviso de devolución sale por `APROBADA` y `PENDIENTE`, no por
  `RECHAZADA`.** Ver Flujo 3.
- **`venta_detalle.numero_serie` se conserva** como el texto por fila. Es
  de donde salen la factura, el PDF, las etiquetas y la impresora térmica,
  y el partido de línea hace que una fila tenga siempre una sola serie. No
  se toca ninguno de esos archivos.

## Qué queda para el plan de implementación

- Número y contenido exacto de la migración (índice sobre `numero_serie` +
  ensanchar `venta_detalle.numero_serie`).
- Endpoint y forma de respuesta del buscador, y si devuelve el historial
  completo de la unidad (compra → depósitos → venta) o solo su estado
  actual más la venta. El mockup de arriba muestra lo segundo.
- Qué pasa con `imagen_serie_url`, que es una sola por fila de
  `venta_detalle`, cuando la fila tiene dos series colgadas. Nota: cada
  unidad ya tiene su propia `imagen_url` en `compra_detalle_series`, así
  que la foto por unidad existe; lo que hay que decidir es qué muestra la
  pantalla de la venta.
- Si el campo de texto del carrito valida el formato del número de alguna
  manera, o acepta cualquier cosa que no esté repetida.
- Reusar o no el componente de series de `TransferenciaDetalle.jsx`, que
  resuelve el mismo problema (escribir, elegir, quitar, cupo por línea) con
  una pantalla distinta.
- Qué muestra exactamente el estado "en tránsito" cuando la transferencia
  está en un estado parcial.
