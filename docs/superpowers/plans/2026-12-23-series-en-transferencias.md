# Número de serie en Transferencias después de emitida — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que en una transferencia en cualquier estado menos ANULADA se pueda
asignar un número de serie a una línea, escribiéndolo o eligiéndolo, con la
elegibilidad validada en el servidor contra dónde está realmente la unidad.

**Architecture:** Una función pura decide, a partir del estado de la
transferencia y los contadores de la línea, en qué ubicaciones puede estar la
unidad (ORIGEN, TRANSITO, DESTINO). Un endpoint nuevo, solo para series, usa
esa decisión para validar y engancha la serie a la línea con el mismo `UPDATE`
atómico + chequeo de `affectedRows` que ya usa `asociarSeriesATransferencia`.
El frontend deja de guardar series con el `PUT` genérico de la transferencia y
pasa a usar el endpoint nuevo.

**Tech Stack:** Node/Express (CommonJS), MariaDB 10.4.32, React/Vite (ESM),
`node --test` para las funciones puras (el repo no tiene framework de pruebas).

**Spec:** `docs/superpowers/specs/2026-12-23-series-en-transferencias-design.md`

## Global Constraints

- Sin tablas nuevas: `compra_detalle_series.id_transferencia_detalle` ya existe.
- `transferencia_detalle` **no** tiene columna de destino: el depósito destino
  está en la cabecera `transferencias.id_deposito_destino`.
- Toda validación de elegibilidad va dentro del propio `UPDATE`, con chequeo de
  `affectedRows`; nunca leer-después-escribir.
- Un duplicado de `UNIQUE (id_producto, numero_serie)` se traduce a HTTP 409,
  como ya hace `cargarSerieManual` (`productos.Controller.js:567`).
- Una serie nunca se le roba a otra transferencia activa: la condición
  `(id_transferencia_detalle IS NULL OR t2.estado IN ('ANULADA','RECIBIDA'))`
  se mantiene, igual que en `inventarioOps.Controller.js:83`.
- Permisos: `checkAnyPermission` con `transferir_solicitar`, `transferir_enviar`
  y `transferir_recibir` sobre `inventario`, siguiendo el precedente de
  `inventario.Routes.js:92`.
- Estados de `transferencias`: `BORRADOR, SOLICITADA, EN_TRANSITO, RECIBIDA,
  PARCIAL, ANULADA`.
- Una unidad `EN_TRANSITO` conserva el depósito de **origen** en
  `id_deposito_actual`.

## Decisiones mías, que el diseño dejaba abiertas

1. **La ubicación viaja explícita en el cuerpo del pedido**
   (`ubicacion: 'ORIGEN' | 'TRANSITO' | 'DESTINO'`), no se adivina. En PARCIAL
   una misma línea tiene unidades en los tres lados a la vez, y quien carga la
   serie es quien tiene el equipo en la mano: el servidor no puede saberlo. El
   frontend la elige solo cuando hay una sola posible, y pregunta cuando hay
   más de una.
2. **En TRANSITO solo se puede escribir, no elegir.** `EN_TRANSITO` solo nace
   de una transferencia, así que no existen series `EN_TRANSITO` libres para
   elegir: una unidad despachada sin serie solo puede recibir una nueva.

## Review Focus

- Una serie que está en otro depósito, pasada por `id_serie` a una línea cuya
  ubicación no la incluye: debe dar 409, no engancharse. (Task 2)
- Una serie ya enganchada a otra transferencia todavía activa: 409. (Task 2)
- Un `numero_serie` ya usado por ese mismo producto: 409 con mensaje claro, no
  500. (Task 3)
- Más series que la cantidad de la línea (4 series en una línea de 3): se
  rechaza con 400. (Task 2)
- Una transferencia ANULADA, o una `ubicacion` que los contadores de la línea
  no permiten (DESTINO con `cantidad_recibida = 0`): 400. (Task 1 la regla,
  Task 2 el endpoint)

---

### Task 1: La regla de ubicación, como función pura

**Files:**
- Create: `backend/utils/seriesUbicacion.js`
- Test: `backend/utils/seriesUbicacion.test.js`

**Interfaces:**
- Produces:
  - `ubicacionesPosibles(estado, { cantidad_enviada, cantidad_despachada, cantidad_recibida }) -> Array<'ORIGEN'|'TRANSITO'|'DESTINO'>`
    — vacío para ANULADA y para estados desconocidos.
  - `permiteElegirExistente(ubicacion) -> boolean` — `false` solo para TRANSITO.

- [ ] **Step 1: Escribir las pruebas que fallan**

```js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ubicacionesPosibles, permiteElegirExistente } = require('./seriesUbicacion');

test('en borrador y solicitada la unidad solo puede estar en el origen', () => {
  const linea = { cantidad_enviada: 3, cantidad_despachada: 0, cantidad_recibida: 0 };
  assert.deepEqual(ubicacionesPosibles('BORRADOR', linea), ['ORIGEN']);
  assert.deepEqual(ubicacionesPosibles('SOLICITADA', linea), ['ORIGEN']);
});

test('despachada del todo y sin recibir: solo transito', () => {
  assert.deepEqual(
    ubicacionesPosibles('EN_TRANSITO', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 0 }),
    ['TRANSITO']
  );
});

test('despachada a medias: queda stock en el origen y unidades viajando', () => {
  assert.deepEqual(
    ubicacionesPosibles('EN_TRANSITO', { cantidad_enviada: 3, cantidad_despachada: 1, cantidad_recibida: 0 }),
    ['ORIGEN', 'TRANSITO']
  );
});

test('parcial con unidades en los tres lados a la vez', () => {
  assert.deepEqual(
    ubicacionesPosibles('PARCIAL', { cantidad_enviada: 5, cantidad_despachada: 4, cantidad_recibida: 2 }),
    ['ORIGEN', 'TRANSITO', 'DESTINO']
  );
});

test('recibida del todo: solo destino', () => {
  assert.deepEqual(
    ubicacionesPosibles('RECIBIDA', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 3 }),
    ['DESTINO']
  );
});

test('anulada no admite ninguna ubicacion', () => {
  assert.deepEqual(
    ubicacionesPosibles('ANULADA', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 3 }),
    []
  );
});

test('un estado desconocido no admite ninguna ubicacion', () => {
  assert.deepEqual(ubicacionesPosibles('LO_QUE_SEA', { cantidad_enviada: 1, cantidad_despachada: 0, cantidad_recibida: 0 }), []);
});

test('los contadores llegan como texto desde la base', () => {
  assert.deepEqual(
    ubicacionesPosibles('PARCIAL', { cantidad_enviada: '5.00', cantidad_despachada: '4.00', cantidad_recibida: '2.00' }),
    ['ORIGEN', 'TRANSITO', 'DESTINO']
  );
});

test('en transito no se puede elegir una serie existente', () => {
  assert.equal(permiteElegirExistente('TRANSITO'), false);
  assert.equal(permiteElegirExistente('ORIGEN'), true);
  assert.equal(permiteElegirExistente('DESTINO'), true);
});
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd backend && node --test utils/seriesUbicacion.test.js`
Expected: FAIL, `Cannot find module './seriesUbicacion'`

- [ ] **Step 3: Implementar las dos funciones en `backend/utils/seriesUbicacion.js`**

Reglas, con los contadores pasados por `Number`: hay unidades en ORIGEN si
`despachada < enviada`; en TRANSITO si `despachada > recibida`; en DESTINO si
`recibida > 0`. ANULADA y cualquier estado fuera del enum devuelven `[]`.
BORRADOR y SOLICITADA devuelven `['ORIGEN']` sin mirar contadores, porque antes
de emitir nada salió. El orden del arreglo es siempre ORIGEN, TRANSITO,
DESTINO.

- [ ] **Step 4: Correr y verificar que pasa**

Run: `cd backend && node --test utils/seriesUbicacion.test.js`
Expected: PASS, 9 pruebas

- [ ] **Step 5: Commit**

```bash
git add backend/utils/seriesUbicacion.js backend/utils/seriesUbicacion.test.js
git commit -m "feat: regla de en que ubicacion puede estar la unidad de una transferencia"
```

---

### Task 2: Enganchar una serie existente a la línea

**Files:**
- Modify: `backend/models/productoSeries.js` (función nueva, junto a `asociarSeriesATransferencia`'s hermanas)
- Modify: `backend/controllers/inventarioOps.Controller.js`
- Modify: `backend/routes/inventario.Routes.js:92` (ruta nueva debajo de la de fecha-llegada)
- Create: `backend/scripts/verificar-series-transferencia.js` (verificación re-ejecutable contra la API local)

**Interfaces:**
- Consumes: `ubicacionesPosibles`, `permiteElegirExistente` de Task 1.
- Produces:
  - `productoSeries.engancharATransferencia(conn, { idSerie, idDetalle, idProducto, idDeposito, estadoSerie }) -> void`
    — lanza `Error('SERIE_NO_DISPONIBLE')` si el `UPDATE` no afecta 1 fila.
  - `POST /api/inventario/transferencias/:id/detalle/:idDetalle/series`
    con cuerpo `{ id_serie, ubicacion }` → `201 { id_serie, numero_serie }`.

- [ ] **Step 1: Escribir la prueba que falla**

No hay framework de integración en el repo, así que la prueba de este paso es
un script de verificación contra la API local, en
`backend/scripts/verificar-series-transferencia.js`, **que sí se commitea**: es
la única cobertura que va a tener la validación, que es el riesgo principal del
diseño, y tiene que quedar re-ejecutable. Sin dependencias nuevas: `fetch` de
Node contra `http://localhost:3050`, credenciales por variable de entorno. Crea
su propia transferencia de prueba, la deja en PARCIAL, y al terminar borra lo
que creó. Debe cubrir:

- 201 al enganchar una serie `EN_STOCK` del depósito de origen con
  `ubicacion: 'ORIGEN'`.
- 409 al enganchar una serie que está en otro depósito.
- 409 al enganchar una serie ya enganchada a otra transferencia activa.
- 400 con `ubicacion: 'DESTINO'` cuando `cantidad_recibida = 0`.
- 400 con `ubicacion: 'TRANSITO'` e `id_serie` (ahí solo se escribe).
- 400 al enganchar una serie de más: línea de cantidad 3 que ya tiene 3 series.
- 400 sobre una transferencia ANULADA.

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd backend && node scripts/verificar-series-transferencia.js`, con el backend levantado.
Expected: todos los casos fallan con 404, la ruta no existe.

- [ ] **Step 3: Implementar `engancharATransferencia` en `backend/models/productoSeries.js`**

Un solo `UPDATE` con las mismas uniones que `asociarSeriesATransferencia`
(`inventarioOps.Controller.js:73`), filtrando por `id_serie`, `id_producto`,
`id_deposito_actual = idDeposito`, `estado = estadoSerie`, y la condición de no
robarle la serie a otra transferencia activa. `affectedRows !== 1` →
`SERIE_NO_DISPONIBLE`.

- [ ] **Step 4: Implementar el controlador `agregarSerieADetalle` en `backend/controllers/inventarioOps.Controller.js`**

Carga la línea y la cabecera en una transacción; `ubicacionesPosibles` decide
si la `ubicacion` pedida es válida (si no, 400 nombrando las posibles);
`permiteElegirExistente` rechaza `id_serie` en TRANSITO (400); cuenta las
series ya enganchadas a la línea contra `cantidad_enviada` y corta con 400 si
no hay lugar; mapea ORIGEN→`id_deposito_origen` de la línea y
DESTINO→`id_deposito_destino` de la cabecera; `SERIE_NO_DISPONIBLE` → 409.
Audita con `auditLog` como el resto del controlador.

- [ ] **Step 5: Agregar la ruta en `backend/routes/inventario.Routes.js`**

`POST /transferencias/:id/detalle/:idDetalle/series`, con `authMiddleware` y el
`checkAnyPermission` de las Global Constraints.

- [ ] **Step 6: Correr la verificación y los dos suites**

Run: `cd backend && node scripts/verificar-series-transferencia.js`, más `cd backend && node --test utils/`
Expected: los 7 casos con el código esperado; suites en verde.

- [ ] **Step 7: Commit**

```bash
git add backend/models/productoSeries.js backend/controllers/inventarioOps.Controller.js backend/routes/inventario.Routes.js backend/scripts/verificar-series-transferencia.js
git commit -m "feat: enganchar una serie existente a una linea de transferencia emitida"
```

---

### Task 3: Escribir una serie nueva

**Files:**
- Modify: `backend/controllers/inventarioOps.Controller.js` (la rama `numero_serie` del mismo controlador)

**Interfaces:**
- Consumes: `productoSeries.cargarManual` (`models/productoSeries.js:50`),
  `productoSeries.moverATransito` (`:79`), y lo de Task 2.
- Produces: el mismo endpoint acepta `{ numero_serie, ubicacion }` además de
  `{ id_serie, ubicacion }`.

- [ ] **Step 1: Ampliar el script de verificación con los casos de escritura**

- 201 escribiendo una serie nueva con `ubicacion: 'ORIGEN'`; queda `EN_STOCK`
  en el origen y enganchada a la línea.
- 201 con `ubicacion: 'TRANSITO'`; queda `EN_TRANSITO`, con
  `id_deposito_actual` en el **origen** y enganchada a la línea.
- 201 con `ubicacion: 'DESTINO'`; queda `EN_STOCK` en el depósito de destino.
- 409 repitiendo un `numero_serie` que ese producto ya tiene.
- 400 mandando `numero_serie` y `id_serie` a la vez.
- 400 con `numero_serie` vacío o solo espacios.

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd backend && node scripts/verificar-series-transferencia.js`
Expected: los casos de escritura fallan; la rama `numero_serie` no existe.

- [ ] **Step 3: Implementar la rama `numero_serie`**

`cargarManual` en el depósito que corresponde a la `ubicacion` (TRANSITO usa el
de origen), después `engancharATransferencia`, y para TRANSITO además
`moverATransito` con `id_deposito_origen`. Todo dentro de la misma transacción
que Task 2 abre, para que un enganche fallido no deje la serie huérfana.
`DUPLICADO` → 409.

- [ ] **Step 4: Correr la verificación y los suites**

Run: `cd backend && node scripts/verificar-series-transferencia.js`, más `cd backend && node --test utils/`
Expected: los 13 casos con el código esperado; suites en verde.

- [ ] **Step 5: Commit**

```bash
git add backend/controllers/inventarioOps.Controller.js backend/scripts/verificar-series-transferencia.js
git commit -m "feat: escribir a mano una serie nueva en una linea de transferencia"
```

---

### Task 4: La pantalla

**Files:**
- Modify: `frontend/src/services/transferencias.service.js`
- Modify: `frontend/src/pages/inventario/TransferenciaDetalle.jsx:253-275` (`guardarSeriesModal`), `:517` (el candado del botón)

**Interfaces:**
- Consumes: el endpoint de Tasks 2 y 3.
- Produces: `transferenciasService.agregarSerieDetalle(id, idDetalle, data)`.

- [ ] **Step 1: Sacar el candado de BORRADOR del botón**

`:517` pasa de `trf.estado === 'BORRADOR' && puedeEditar` a
`trf.estado !== 'ANULADA' && puedeTocarSeries`, donde `puedeTocarSeries`
combina los tres permisos de las Global Constraints, como ya hace
`puedeEditarFechaLlegada` (`:300`).

- [ ] **Step 2: Agregar `agregarSerieDetalle` al servicio**

`(id, idDetalle, data) => api.post('/inventario/transferencias/' + id + '/detalle/' + idDetalle + '/series', data)`.

- [ ] **Step 3: Reemplazar el guardado del modal**

`guardarSeriesModal` deja de llamar a `transferenciasService.update` con el
detalle entero y pasa a llamar al endpoint nuevo. En BORRADOR el
comportamiento visible no cambia.

- [ ] **Step 4: Agregar el campo de texto y la elección de ubicación**

El modal gana un campo para escribir un número de serie. La lista de
elegibles se pide solo cuando `permiteElegirExistente` lo admite. Cuando el
endpoint informa más de una ubicación posible (PARCIAL), el modal pregunta;
con una sola, la manda sin preguntar.

- [ ] **Step 5: Verificar en el navegador**

Sobre TRF-202612-0004 (estado PARCIAL): el botón de series aparece, se escribe
una serie nueva, queda listada en la línea, y recargando sigue ahí. Repetir el
mismo número da el mensaje de duplicado y no rompe la pantalla.

- [ ] **Step 6: Correr lint y build**

Run: `cd frontend && npx eslint src/pages/inventario/TransferenciaDetalle.jsx src/services/transferencias.service.js && npx vite build`
Expected: sin problemas nuevos sobre la línea de base; build completo.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/services/transferencias.service.js frontend/src/pages/inventario/TransferenciaDetalle.jsx
git commit -m "feat: cargar series en una transferencia ya emitida desde la pantalla"
```

---

## Al cerrar

- Avisar que el endpoint queda disponible para cualquier estado menos ANULADA,
  así que una transferencia ya recibida sigue admitiendo series: es lo pedido,
  pero conviene que el cliente lo sepa.
- La marca por producto de "maneja número de serie" sigue sin existir: el campo
  se ofrece en toda línea, igual que en Compras y Ventas.
