# MCM incluye el bono del vendedor — diseño

## Intención

El cliente definió la fórmula del costo mayorista así:

    MCM = Real (costo) + Logística (LOG) + Bono vendedor

Hoy el sistema calcula `MCM = Real + LOG`, dejando el bono afuera. El pedido es
meter el bono adentro.

El cliente agregó "y Costo real = MCM". Eso **ya se cumple**: el cuadro
"Costo total" muestra `costo_mcm`, y en la base `productos.costo_total` es una
columna generada (`GENERATED ALWAYS AS (costo_mcm) STORED`). No hay nada que
cambiar ahí.

## El problema de fondo: el bono se descontaría dos veces

Hoy la utilidad se calcula:

    utilidad = precio_publico − costo_mcm − bono

O sea, el bono **ya se descuenta aparte**. En la cocina ABBA AG202-3TC:
4100 − 3550 − 50 = 500, que es lo que muestra la pantalla.

Si se mete el bono al MCM sin tocar la utilidad, quedaría
4100 − 3600 − 50 = 450: el bono descontado dos veces.

Por eso el cambio es doble e inseparable:

| | Antes | Después |
|---|---|---|
| MCM | Real + LOG | Real + LOG + Bono |
| Utilidad | Público − MCM − Bono | Público − MCM |

Efecto en el producto del ejemplo: MCM 3550 → **3600**, utilidad **500** (igual),
margen 14.1% → **13.9%** (correcto: el costo contra el que se compara es mayor).

## Objetivos

- Una sola fórmula del MCM, igual en toda la aplicación.
- La utilidad no cambia de valor para ningún producto.
- Los 386 productos existentes quedan con el criterio nuevo.

## No objetivos

- No se tocan precios de venta (`precio_publico`, `precio_mayor`) de productos
  ya cargados. Ver "Decisiones".
- No se toca nada de series, transferencias ni compras.

## Anti-objetivo

Que después del cambio convivan dos criterios de MCM en la misma lista de
productos, o que la utilidad cambie de valor sin que nadie lo haya pedido.

## Estado actual

El MCM se calcula solo en **un** lugar; en los otros dos se escribe a mano:

| Pantalla | MCM | Resumen utilidad/margen |
|---|---|---|
| `ProductoDetalle.jsx` (edición) | automático (`handleChange`, línea ~96) | sí (línea ~135) |
| `ProductoDetalle.jsx` (lectura) | — | sí (línea ~1090) |
| `Productos.jsx` (alta) | a mano (línea ~585) | sí (línea ~597) |
| `CompraForm.jsx` (alta rápida) | a mano (línea ~1593) | no |

El backend (`productos.Controller.js`) no calcula nada: guarda lo que le llega.
La importación de lista de precios (`herramientas.Controller.js`) toma la
columna MCM del Excel del cliente tal cual.

Datos: 386 productos, 374 con bono > 0, 379 donde hoy `MCM = Real + LOG`
(7 fueron ajustados a mano alguna vez), 308 donde `precio_mayor = MCM`.

## Aproximaciones consideradas

1. **Cambiar solo la fórmula donde ya se auto-calcula.** Lo mínimo. Se descarta:
   en las dos pantallas de alta el MCM se escribe a mano, así que el producto
   nacería violando la fórmula y nadie se enteraría.

2. **Calcular el MCM solo en el backend, al guardar.** El MCM se deriva siempre,
   venga de donde venga, pero el usuario no vería el número hasta después de
   guardar. Se descarta sola: el resumen de utilidad y margen tiene que
   actualizarse mientras se escribe.

3. **Calcular el MCM en las tres pantallas y en el backend al guardar, con el
   campo de solo lectura.** (elegida) El usuario ve el número salir solo de
   Real + LOG + Bono mientras escribe, y el backend lo recalcula al guardar,
   así que ninguna pantalla vieja ni llamada directa a la API puede dejar un
   MCM que contradiga la fórmula.

   **Corrección sobre lo conversado:** al escribir el plan verifiqué que la
   importación de Excel (`herramientas.Controller.js:528`) escribe con su
   propia consulta `UPDATE productos SET ?`, sin pasar por `crearProducto` ni
   `actualizarProducto`. Entonces calcular el MCM en esos dos endpoints **no**
   toca la importación, que era la razón por la que habíamos descartado el
   backend. Se hace en los dos lados. La importación sigue tomando el MCM del
   Excel del cliente, tal como se decidió.

## Decisiones del cliente

- **Recalcular los 386 productos existentes** con una migración, para que no
  convivan dos criterios. Respaldo de la tabla antes.
- **El precio mayorista sigue copiando el MCM** al editar Real o Logística, o
  sea que pasa a incluir el bono.

## Decisiones mías (corregibles)

- **La migración recalcula `costo_mcm`, pero no toca `precio_mayor`.** Aunque
  hoy 308 productos tienen mayorista = MCM, subirles el precio de venta en
  silencio es una decisión comercial, no técnica. Quedan como están hasta que
  alguien edite el producto.
- **Se recalculan los 386, incluidos los 7 cuyo MCM no coincide hoy con
  Real + LOG.** Los listo en el reporte por si alguno era intencional.
- **Hay DOS importaciones de Excel, y se tratan distinto** (corregido tras la
  revisión de la rama; antes este documento hablaba de una sola):
  - *Lista de precios* (`herramientas.Controller.js:514`): el MCM viene de la
    columna del cliente, tal cual. **Se deja como está**, por decisión suya. Si
    su Excel sigue trayendo Real + LOG sin bono, los productos importados
    nacerán con el criterio viejo. Hay que avisarle.
  - *Plantilla estándar* (`herramientas.Controller.js:602`): esa planilla la
    exporta el propio sistema y trae real, logística y bono. **Acá el MCM se
    recalcula**, así que editar la columna del bono y reimportar ya no puede
    dejar un MCM que contradiga la fórmula.

## Qué queda para quien lo construya

- Dónde poner el helper compartido del cálculo (hoy la fórmula de utilidad está
  duplicada en tres lugares; conviene un solo origen).
- El texto exacto de la ayuda bajo el campo MCM.
