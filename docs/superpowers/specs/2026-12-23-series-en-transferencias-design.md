# Número de serie en Transferencias después de emitida

**Fecha:** 2026-12-23
**Tamaño:** cambio chico tirando a proyecto — un endpoint nuevo y un modal.
Si al planificarlo crece, se corta y se avisa.

## Qué se pide y por qué

El cliente pidió: *"que tenga la opción de ingresar en especial en ventas,
compras, transferencias, se pueda ingresar el número de serie del mismo sistema
o manualmente una vez que se haya emitido"*.

Dos de los tres módulos ya cumplen:

| Módulo | ¿Se puede escribir a mano? | ¿Después de emitido? | Candado actual |
|---|---|---|---|
| Compras | Sí, con foto opcional | Sí | Solo permisos; se cierra si está ANULADO (`CompraDetalle.jsx:1315`) |
| Ventas | Sí, texto libre + lista de stock | Sí | Se cierra si está ANULADA o DEVUELTA (`VentaDetalle.jsx:364`) |
| Transferencias | **No**, solo se eligen de una lista | **No** | Botón limitado a BORRADOR (`TransferenciaDetalle.jsx:517`) |

Así que el trabajo es sólo Transferencias, y son dos huecos: no se puede
escribir una serie nueva, y no se puede tocar nada una vez emitida.

## Por qué no alcanza con sacar el `BORRADOR` de un `if`

El backend rechaza el `PUT` genérico de la transferencia fuera de BORRADOR
(`inventarioOps.Controller.js:322`), y el ayudante que engancha series a una
línea exige que cada serie esté **EN_STOCK y en el depósito de origen**
(`inventarioOps.Controller.js:73`).

Después de emitir, esa condición deja de describir dónde está la unidad:

| Estado de la transferencia | Dónde está la unidad | Cómo se la reconoce |
|---|---|---|
| BORRADOR, SOLICITADA | Todavía en el origen | `EN_STOCK` + `id_deposito_actual = origen` |
| EN_TRANSITO, PARCIAL | Lo pendiente en el origen; lo despachado, viajando | `EN_STOCK` en origen, **o** `EN_TRANSITO` enganchada a esta línea |
| RECIBIDA | En el destino | `EN_STOCK` + `id_deposito_actual = destino` |
| ANULADA | Cerrada | No se toca |

Una unidad `EN_TRANSITO` conserva el depósito de origen en
`id_deposito_actual` (`moverATransito` sólo cambia el estado; por eso
`revertirATransito` tiene que reponer el origen a mano).

## Objetivos

- En una transferencia en cualquier estado menos ANULADA, se puede asignar un
  número de serie a una línea: **escribiéndolo** (se crea si no existe) o
  **eligiéndolo** de las unidades elegibles.
- La serie queda ligada a la línea (`id_transferencia_detalle`), así el
  documento muestra qué series viajaron en él, igual que en Compras.
- La elegibilidad se valida **en el servidor**, contra dónde está realmente la
  unidad según el estado de la transferencia.

## No objetivos

- No se toca Ventas ni Compras: ya cumplen.
- No se agrega la marca por producto de "este maneja número de serie". Hoy no
  existe en ningún módulo y el campo se ofrece para todo; se deja igual por
  consistencia. Queda anotado como posible trabajo futuro.
- No se tocan los modales de enviar y recibir, que ya permiten marcar series.
- No se abre el `PUT` genérico de la transferencia fuera de BORRADOR.
- No se crea ninguna tabla: `compra_detalle_series.id_transferencia_detalle` ya
  existe.

## Anti objetivos

Esto sería un fracaso aunque funcione:

- Que se pueda enganchar a una línea una serie que está en un depósito por el
  que esa línea nunca pasó.
- Que se le robe en silencio una serie a otra transferencia todavía activa.
- Resolverlo con leer-después-escribir en vez del `UPDATE` atómico con chequeo
  de `affectedRows` que el código actual ya usa para cerrar esa carrera.

## Restricciones

- MariaDB 10.4.32. Sin tablas nuevas.
- `transferencia_detalle` **no** tiene columna de destino: el depósito destino
  vive en la cabecera `transferencias`.
- El `UNIQUE (id_producto, numero_serie)` es lo que detecta duplicados; se
  traduce a 409, como ya hace `cargarSerieManual`.
- Permisos: sigue el precedente de la ruta de fecha de llegada
  (`inventario.Routes.js:92`), que usa `checkAnyPermission` porque el dato lo
  carga tanto quien despacha como quien recibe. Acá pasa lo mismo y por el
  mismo motivo: de quién es la unidad depende del estado.

## Caminos considerados

1. **Un endpoint de series propio de la línea, que conoce el estado.**
   (elegida) Acepta cualquier estado menos ANULADA y ajusta la regla de
   elegibilidad al momento del viaje. Para escribir una nueva reusa
   `cargarManual`.
2. **Abrir el `PUT` genérico fuera de BORRADOR.** Descartada: ese `PUT`
   reescribe el detalle entero — cantidades, productos, depósitos —, así que
   abrirlo después de emitida deja editar cosas que ya movieron stock. Y
   además **no resuelve el caso pedido**: habría que tocar igual la validación
   de elegibilidad, porque una unidad ya recibida no está EN_STOCK en el
   origen.
3. **Mandar al usuario a la pantalla de series del producto.** Descartada por
   el usuario: casi no cuesta backend (el endpoint de backfill ya existe), pero
   la serie queda con `id_transferencia_detalle` en nulo, sin rastro de por qué
   transferencia entró.

Decisión del usuario, sobre la 1: *"dale, arranca con la 1"*, después de
preguntar explícitamente por qué. Lo que inclinó la balanza fue el caso real:
TRF-202612-0004 está en PARCIAL, y con la 2 cargarle la serie a un equipo ya
recibido falla igual.

## Cómo se hace

**Endpoint nuevo:**
`POST /api/inventario/transferencias/:id/detalle/:idDetalle/series`

Cuerpo: `numero_serie` (texto) **o** `id_serie` (elegir una existente), y foto
opcional, igual que `cargarSerieManual`.

**Elegir una existente (`id_serie`):** un solo `UPDATE` atómico que engancha la
serie a la línea, con la condición de elegibilidad que corresponda al estado
(tabla de arriba), más la condición que ya existe de no robarle la serie a otra
transferencia activa. Si `affectedRows` no da, 409 y rollback — el mismo patrón
de `asociarSeriesATransferencia`.

**Escribir una nueva (`numero_serie`):** se crea con `cargarManual` en el
depósito que corresponde al estado (origen si todavía no salió, destino si ya
llegó) y se engancha a la línea. Para una unidad despachada y no recibida se
crea en el origen y se pasa a `EN_TRANSITO` con `moverATransito`, así no hace
falta una vía de escritura nueva. Duplicado → 409.

**Frontend:** el botón de series de la línea deja de estar limitado a BORRADOR
y pasa a cerrarse sólo en ANULADA. El modal gana un campo de texto para
escribir una serie, al lado de la lista que ya tiene; la lista pasa a pedir las
elegibles según el estado.

## Qué queda para quien lo construya

- El texto exacto de los mensajes y el rótulo del campo nuevo.
- Si el modal ofrece subir foto (el endpoint lo soporta; la pantalla de Compras
  lo hace, la de Transferencias hoy no).
- Cómo se ordena la lista de elegibles cuando hay unidades en dos sitios a la
  vez (PARCIAL).

## Riesgo principal

La validación. Son tres reglas en vez de una, y el error feo es dejar enganchar
una serie que está en otro lado. Las pruebas tienen que cubrir cada estado de
la tabla, incluido el intento de enganchar una serie de otro depósito y el de
robársela a otra transferencia activa.
