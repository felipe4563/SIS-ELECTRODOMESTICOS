# Buscar una serie vendida — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un número de serie en la mano se pueda buscar y conteste si esa unidad se vendió, cuándo y a quién — y que el dato quede registrado al vender, escribiéndolo a mano si hace falta.

**Architecture:** Tres frentes sobre lo que ya existe. (1) El carrito de ventas acepta series escritas, no solo tildadas: lo escrito crea la unidad en `compra_detalle_series` y la marca `VENDIDA` dentro de la transacción de la venta. (2) Una venta ya emitida acepta varias series por línea **colgadas de la misma fila** de `venta_detalle` — sin partirla — con el texto de `numero_serie` recalculado como lista separada por coma. (3) Una pantalla nueva en Inventario busca por número y muestra el estado de la unidad más, según permiso, los datos de la venta.

**Tech Stack:** Node/Express + mysql2 (sin ORM), React 18 + Vite + Tailwind, MariaDB 10.4. Sin framework de tests: helpers puros con `node --test`, y un script de verificación contra la API viva (`backend/scripts/verificar-series-venta.js`) con los mismos candados que `verificar-series-transferencia.js`.

**Spec:** `docs/superpowers/specs/2026-12-24-buscar-serie-vendida-design.md`

## Global Constraints

- Elegir o escribir una serie es **siempre opcional**: una venta sin ninguna serie se guarda exactamente como hoy.
- El total de una venta **nunca cambia** por nada de este plan.
- **No se parte ninguna línea** en el camino de después de la venta. Al crear la venta, `insertarLineaVentaConSeries` sigue partiendo como hoy: no se toca.
- Los archivos de impresión (`VentaImprimir.jsx`, `VentaPDF.jsx`, `EtiquetasImprimir.jsx`, `lib/tomatePrinter.js`) **no se modifican** en ningún task.
- `venta_detalle.numero_serie` sigue siendo el texto que se imprime. Con varias series es la lista unida por `', '` (coma + espacio), en el orden de `id_serie`.
- Permisos del camino de ventas: `checkAnyPermission([['crear_menor','ventas'],['crear_mayor','ventas'],['editar_borrador','ventas']])`. **Ojo:** las rutas de hoy usan `['crear','ventas']`, que no existe como permiso (`buildAbilityForPermisos` parte `modulo.accion` y la tabla `permisos` solo tiene `ventas.crear_menor` y `ventas.crear_mayor`). Ese par nunca matchea.
- Permiso del buscador: `checkAnyPermission([['ver','inventario'],['ver_todos_depositos','inventario']])`, **sin** filtro por sucursal.
- Los mensajes de error al usuario van en castellano rioplatense, en la clave `mensaje` del JSON (es lo que usa `ventas.Controller.js`), no en `error`.
- Ninguna función de `models/productoSeries.js` abre su propia transacción: recibe `db`/`conn` del llamador.
- **La foto de serie no se toca.** `venta_detalle.imagen_serie_url` es una sola por fila y sigue funcionando como hoy (el botón "+ foto serie" de la pantalla de la venta). La foto por unidad ya existe aparte, en `compra_detalle_series.imagen_url`, y mostrarla o subirla desde la venta queda fuera de este plan.

## Review Focus

1. **El mismo número escrito dos veces en la misma línea del carrito** — tiene que dar 400 antes de insertar nada, no crear una unidad y fallar en la segunda por `UNIQUE`. (Task 3)
2. **Dos ventas simultáneas tipeando el mismo número de una unidad que existe `EN_STOCK`** — una gana, la otra recibe 409 y no deja la unidad colgada de las dos. (Task 4)
3. **Mayúsculas y espacios**: `' sn-001 '` y `'SN-001'` apuntan a la misma unidad — el collation de MariaDB es insensible a mayúsculas, así que el `UNIQUE` los trata como iguales y el código tiene que trimear y no sorprenderse. (Task 3)
4. **Bajar la cantidad de una línea de un borrador por debajo de las series ya enganchadas** — no puede quedar una unidad `VENDIDA` huérfana ni una fila con más series que unidades. (Task 6)
5. **Buscar un número que contiene `%` o `_`** — son comodines de `LIKE` y no pueden comportarse como tales; y un número presente en dos productos distintos devuelve los dos, no uno. (Task 8)

---

## Estructura de archivos

**Base de datos**
- Crear: `bd/migracion_42_buscar_serie_vendida.sql` — índice sobre `numero_serie` y ensanchado de `venta_detalle.numero_serie`.

**Backend**
- Modificar: `backend/models/productoSeries.js` — `resolverSerieEscrita` (crear o enganchar) y `buscarPorNumero`.
- Crear: `backend/utils/seriesVenta.js` — helpers puros: normalizar lo escrito y armar el texto de la línea.
- Crear: `backend/utils/seriesVenta.test.js` — sus tests con `node --test`.
- Modificar: `backend/controllers/ventas.Controller.js` — `getVenta` (agrupar series), `crearVenta`/`updateVenta` (aceptar escritas), `agregarSerieAVentaDetalle`, `quitarSerieDeVentaDetalle`.
- Modificar: `backend/routes/ventas.Routes.js` — rutas nuevas y arreglo del par de permisos.
- Modificar: `backend/controllers/inventario.Controller.js` — `buscarSerie`.
- Modificar: `backend/routes/inventario.Routes.js` — ruta del buscador.
- Crear: `backend/scripts/verificar-series-venta.js` — verificación contra la API viva.

**Frontend**
- Modificar: `frontend/src/pages/ventas/VentaForm.jsx` — campo de texto en `SeriesSelector`.
- Modificar: `frontend/src/pages/ventas/VentaDetalle.jsx` — varias series por línea, agregar y quitar.
- Modificar: `frontend/src/services/ventas.service.js` — métodos nuevos.
- Crear: `frontend/src/pages/inventario/BuscarSerie.jsx` — la pantalla.
- Modificar: `frontend/src/services/inventario.service.js` — método de búsqueda.
- Modificar: `frontend/src/App.jsx` y `frontend/src/components/sidebar.jsx` — ruta y menú.

---

## Task 1: Migración 42

**Files:**
- Create: `bd/migracion_42_buscar_serie_vendida.sql`

**Interfaces:**
- Produces: índice `idx_cds_numero_serie` sobre `compra_detalle_series(numero_serie)`; `venta_detalle.numero_serie` pasa a `varchar(255)`.

- [ ] **Step 1: Verificar el estado de partida**

Run: `/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos -e "SHOW INDEX FROM compra_detalle_series WHERE Key_name='idx_cds_numero_serie'; SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='bd_electrodomesticos' AND TABLE_NAME='venta_detalle' AND COLUMN_NAME='numero_serie';"`
Expected: el índice no aparece (0 filas) y el tipo es `varchar(80)`.

- [ ] **Step 2: Escribir la migración**

Con cabecera comentada explicando las dos razones, en el estilo de `bd/migracion_41_mcm_incluye_bono.sql`: el índice único existente empieza por `id_producto` y no sirve para buscar por número solo; y la columna de la venta pasa a listar varias series separadas por coma, donde 80 caracteres se desbordan (una serie sola admite 100).

```sql
CREATE INDEX idx_cds_numero_serie ON compra_detalle_series (numero_serie);
ALTER TABLE venta_detalle MODIFY COLUMN numero_serie VARCHAR(255) NULL;
```

- [ ] **Step 3: Aplicarla**

Run: `/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos < bd/migracion_42_buscar_serie_vendida.sql`
Expected: sin salida y sin error.

- [ ] **Step 4: Verificar el resultado**

Run: el mismo comando del Step 1.
Expected: el índice aparece con `Column_name = numero_serie` y `Non_unique = 1`; el tipo es `varchar(255)`.

- [ ] **Step 5: Commit**

Los `.sql` están en `.gitignore` (`*.sql`), así que la migración se agrega forzada — es el patrón ya establecido en este repo: los dumps no se commitean, las migraciones sí.

```bash
git add -f bd/migracion_42_buscar_serie_vendida.sql
git commit -m "feat: migracion 42, indice de numero de serie y columna mas ancha"
```

---

## Task 2: El detalle de una venta deja de duplicar filas

**Files:**
- Modify: `backend/controllers/ventas.Controller.js:519-534` (`getVenta`)

**Interfaces:**
- Produces: cada objeto de `detalle` gana `series: [{ id_serie, numero_serie, imagen_url }]`, ordenado por `id_serie`, vacío si la línea no tiene ninguna. `id_serie` y `serie_numero_inventario` se conservan tal como están hoy, apuntando a la primera serie de la línea (los usa el modo edición del borrador en `VentaForm.jsx`).

**Por qué va primero:** la consulta de hoy hace `LEFT JOIN compra_detalle_series cds ON cds.id_venta_detalle = vd.id_detalle` con un comentario que dice "a lo sumo una: cada fila con serie es de cantidad 1". En cuanto una fila tenga dos series, ese JOIN devuelve la línea **dos veces** y la venta se ve con renglones duplicados. Todo el resto del plan depende de esto.

- [ ] **Step 1: Escribir el caso en el script de verificación**

Todavía no existe el script (lo crea el Task 4). Para este task la prueba es manual y reproducible con SQL: enganchar a mano dos series a una misma línea y pedir la venta por la API.

```bash
# Elegir una línea de venta de cantidad >= 2 y dos series EN_STOCK del mismo producto
/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos -e "
  UPDATE compra_detalle_series SET estado='VENDIDA', id_deposito_actual=NULL, id_venta_detalle=<ID_DETALLE>
  WHERE id_serie IN (<S1>,<S2>);"
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:3050/api/ventas/<ID_VENTA> \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0)).detalle; console.log('filas',d.length, 'series', JSON.stringify(d.map(x=>x.series)))"
```

- [ ] **Step 2: Correrlo y ver el fallo**

Expected: la línea aparece **dos veces** en `detalle` y `series` es `undefined`.

- [ ] **Step 3: Agrupar las series en la consulta**

Sacar el `LEFT JOIN` de la consulta principal y traer las series en una segunda consulta sobre `compra_detalle_series WHERE id_venta_detalle IN (?)`, agrupándolas por línea en JavaScript. La segunda consulta no se dispara si no hay filas. Reemplazar el comentario viejo del JOIN por uno que diga que una fila puede tener varias series desde este cambio.

- [ ] **Step 4: Correr de nuevo**

Expected: la línea aparece **una sola vez**, con `series` de largo 2 y los dos números.

- [ ] **Step 5: Dejar la base como estaba**

```bash
/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos -e "
  UPDATE compra_detalle_series SET estado='EN_STOCK', id_deposito_actual=<ID_DEPOSITO>, id_venta_detalle=NULL
  WHERE id_serie IN (<S1>,<S2>);"
```

- [ ] **Step 6: Verificar que el borrador sigue funcionando**

Abrir en el navegador un borrador que tenga una serie elegida, en modo edición, y confirmar que la serie sigue apareciendo tildada en su línea.
Expected: tildada, igual que antes del cambio.

- [ ] **Step 7: Commit**

```bash
git add backend/controllers/ventas.Controller.js
git commit -m "fix: una linea de venta puede tener varias series sin duplicarse en el detalle"
```

---

## Task 3: Helpers puros de series escritas

**Files:**
- Create: `backend/utils/seriesVenta.js`
- Test: `backend/utils/seriesVenta.test.js`

**Interfaces:**
- Produces:
  - `normalizarSeriesEscritas(valor)` → `{ ok: boolean, numeros: string[] }`. Trimea cada elemento, descarta los vacíos, rechaza (`ok:false`) si no es array, si algún elemento no es string, si alguno pasa de 100 caracteres, o si hay duplicados comparando sin distinguir mayúsculas.
  - `textoDeSeries(numeros)` → `string|null`. Une con `', '`; devuelve `null` si el array está vacío.
  - `cupoDeLinea(cantidad, yaEnganchadas)` → `number`. `Math.max(0, Math.floor(Number(cantidad)) - yaEnganchadas)`.

- [ ] **Step 1: Escribir los tests**

En `backend/utils/seriesVenta.test.js`, con `node:test` y `node:assert/strict`, mismo estilo que `backend/utils/seriesUbicacion.test.js`:

```js
test('normaliza y trimea los numeros escritos', () => {
  assert.deepEqual(normalizarSeriesEscritas([' SN-001 ', 'SN-002']), { ok: true, numeros: ['SN-001', 'SN-002'] });
});

test('descarta los vacios sin fallar', () => {
  assert.deepEqual(normalizarSeriesEscritas(['SN-001', '   ', '']), { ok: true, numeros: ['SN-001'] });
});

test('rechaza duplicados ignorando mayusculas', () => {
  assert.equal(normalizarSeriesEscritas(['sn-001', 'SN-001']).ok, false);
});

test('rechaza lo que no es array', () => {
  assert.equal(normalizarSeriesEscritas('SN-001').ok, false);
});

test('rechaza un numero de mas de 100 caracteres', () => {
  assert.equal(normalizarSeriesEscritas(['x'.repeat(101)]).ok, false);
});

test('sin valor es una lista vacia valida', () => {
  assert.deepEqual(normalizarSeriesEscritas(undefined), { ok: true, numeros: [] });
});

test('el texto de la linea une con coma y espacio', () => {
  assert.equal(textoDeSeries(['SN-001', 'SN-002']), 'SN-001, SN-002');
});

test('sin series el texto es null', () => {
  assert.equal(textoDeSeries([]), null);
});

test('el cupo descuenta lo ya enganchado', () => {
  assert.equal(cupoDeLinea(2, 1), 1);
});

test('el cupo nunca es negativo', () => {
  assert.equal(cupoDeLinea(2, 5), 0);
});
```

- [ ] **Step 2: Correrlos y verlos fallar**

Run: `cd backend && node --test utils/seriesVenta.test.js`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Escribir `backend/utils/seriesVenta.js`**

Las tres funciones de arriba, con `module.exports`. Cabecera comentada diciendo para qué sirve cada una y por qué el duplicado se compara sin distinguir mayúsculas (el collation de la base es insensible, así que `'sn-001'` y `'SN-001'` chocarían contra el `UNIQUE` igual).

- [ ] **Step 4: Correrlos y verlos pasar**

Run: `cd backend && node --test utils/seriesVenta.test.js`
Expected: `# pass 10`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add backend/utils/seriesVenta.js backend/utils/seriesVenta.test.js
git commit -m "feat: helpers de series escritas a mano en una venta"
```

---

## Task 4: Escribir series nuevas al crear o editar una venta

**Files:**
- Modify: `backend/models/productoSeries.js` (agregar `resolverSerieEscrita`)
- Modify: `backend/controllers/ventas.Controller.js` — `insertarLineaVentaConSeries` (~l.104), validación en `crearVenta` (~l.596) y `updateVenta` (~l.771)
- Create: `backend/scripts/verificar-series-venta.js`

**Interfaces:**
- Consumes: `normalizarSeriesEscritas`, `textoDeSeries` del Task 3.
- Produces:
  - `productoSeries.resolverSerieEscrita(conn, { id_producto, id_deposito, numero_serie, id_usuario })` → `{ id_serie }`. Intenta crear la unidad (`origen='MANUAL'`, `EN_STOCK` en ese depósito). Si el número ya existe para ese producto, en vez de fallar mira dónde está la unidad y, si está `EN_STOCK` en **ese** depósito y no la reserva una transferencia activa, devuelve su `id_serie`. Si no, lanza `Error` con `message` en `'SERIE_EN_OTRO_DEPOSITO' | 'SERIE_EN_TRANSITO' | 'SERIE_YA_VENDIDA'`.
  - Cada ítem del carrito acepta `series_nuevas: string[]` además de `series: number[]`.

- [ ] **Step 1: Escribir el script de verificación con los casos nuevos**

Copiar los candados de `backend/scripts/verificar-series-transferencia.js` **tal cual**: `exigirBaseDePrueba()` exigiendo `VERIFICAR_SERIES_OK === 'si'`, `CONTRASENA` sin valor por defecto, API solo `localhost`/`127.0.0.1`, y `SELECT DATABASE()` fuera de `PROHIBIDAS = ['megaelectra']`; `abortar()` que lanza en vez de `process.exit`; limpieza final envuelta en `if (baseVerificada)`. Los casos de este task:

- Crear una venta de cantidad 2 con `series_nuevas: ['VERIF-V1','VERIF-V2']` → 201, y la venta queda con dos filas de cantidad 1 (el partido de línea al crear no cambia), cada una con su `numero_serie`.
- Las dos unidades quedan `VENDIDA` con `id_venta_detalle` apuntando a su fila.
- El mismo número dos veces en la misma línea → 400, y **ninguna** unidad creada.
- `series_nuevas` con más elementos que la cantidad de la línea → 400.
- Escribir el número de una serie que ya existe `EN_STOCK` **en ese depósito** → 201 y se engancha esa misma unidad (su `id_serie` no cambia, no se creó una nueva).
- Escribir el número de una serie `EN_STOCK` en **otro** depósito → 400 con mensaje que lo dice.
- Escribir el número de una serie ya `VENDIDA` → 400 con mensaje que nombra la venta.
- Anular la venta → las unidades escritas a mano vuelven a `EN_STOCK` (lo hace `revertirVenta`, que ya existe).
- **Dos ventas a la vez escribiendo el número de la misma unidad `EN_STOCK`** (Review Focus 2): disparar los dos `POST /ventas` con `Promise.all`, sin `await` entre medio. Una responde 201 y la otra 400 o 409; la unidad termina con un solo `id_venta_detalle`, y la venta que perdió no quedó a medio crear.

- [ ] **Step 2: Correrlo y ver el fallo**

Run: `cd backend && VERIFICAR_SERIES_OK=si CONTRASENA=... node scripts/verificar-series-venta.js`
Expected: FAIL en el primer caso — `series_nuevas` se ignora y la venta sale sin series.

- [ ] **Step 3: Implementar `resolverSerieEscrita` en `backend/models/productoSeries.js`**

Reusa `cargarManual` para el camino feliz y, al recibir `DUPLICADO`, hace un `SELECT cds.id_serie, cds.estado, cds.id_deposito_actual, t2.estado AS estado_transferencia, v.numero AS venta_numero` con los mismos `LEFT JOIN` de transferencia que usa `marcarVendidaValidada`, más el join a `ventas` para poder nombrarla. Exportarla en `module.exports`.

- [ ] **Step 4: Aceptar `series_nuevas` en el controlador**

En `crearVenta` y `updateVenta`, al lado de la validación de `it.series` que ya existe: normalizar con `normalizarSeriesEscritas`, responder 400 si `ok:false`, y 400 si `it.series.length + it.series_nuevas.length > Number(it.cantidad)`. En `insertarLineaVentaConSeries`, antes de armar las filas, resolver cada número escrito a `id_serie` con `resolverSerieEscrita` y sumarlos a `idsSerie` — así el resto de la función (partido de línea, prorrateo, `marcarVendidaValidada`) no cambia. Mapear los tres `message` a 400 con el texto que corresponda, y `SERIE_NO_DISPONIBLE` a 409.

- [ ] **Step 5: Correr el script y verlo pasar**

Run: el mismo comando del Step 2.
Expected: todos los casos `ok`, `0 fallas`.

- [ ] **Step 6: Verificar que no quedó basura**

Run: `/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos -e "SELECT COUNT(*) AS restos FROM compra_detalle_series WHERE numero_serie LIKE 'VERIF-%';"`
Expected: `restos 0`.

- [ ] **Step 7: Commit**

```bash
git add backend/models/productoSeries.js backend/controllers/ventas.Controller.js backend/scripts/verificar-series-venta.js
git commit -m "feat: escribir series nuevas al crear o editar una venta"
```

---

## Task 5: El campo para escribir en el carrito

**Files:**
- Modify: `frontend/src/pages/ventas/VentaForm.jsx` — `SeriesSelector` (desde l.213)

**Interfaces:**
- Consumes: `series_nuevas` del Task 4.
- Produces: cada fila del carrito manda `series_nuevas: string[]` junto a `series: number[]`.

- [ ] **Step 1: Agregar el campo de texto**

Dentro del panel que abre "Elegir series", arriba de la lista: un `<input>` con su botón Agregar, mismo patrón que `TransferenciaDetalle.jsx` ya resuelve. Enter agrega. Al agregar, el número se suma a `fila.series_nuevas`, el campo se vacía y el número aparece listado abajo con un botón para quitarlo. El campo y el botón se deshabilitan cuando `series.length + series_nuevas.length >= Number(fila.cantidad)`, con el aviso *"Ya hay una serie por cada unidad: quitá una para escribir otra."*

El texto de `numero_serie` de la fila pasa a unir las dos listas: `[...series.map(s => s.numero_serie), ...series_nuevas].join(', ')`.

- [ ] **Step 2: Recortar también lo escrito al bajar la cantidad**

El `useEffect` que ya recorta `seriesSel` cuando baja `fila.cantidad` tiene que recortar el total de las dos listas, no solo las elegidas.

- [ ] **Step 3: Pasar el eslint**

Run: `cd frontend && npx eslint src/pages/ventas/VentaForm.jsx`
Expected: sin errores nuevos respecto de la línea de base. Comparar corriendo el mismo comando sobre el archivo sin los cambios (`git stash push` del archivo, correr, `git stash pop`).

- [ ] **Step 4: Compilar**

Run: `cd frontend && npx vite build`
Expected: termina sin errores.

- [ ] **Step 5: Probar en el navegador**

Vender 2 unidades de un producto sin ninguna serie cargada: abrir "Elegir series", escribir dos números, crear la venta, y abrir la venta creada.
Expected: la venta tiene dos renglones de cantidad 1, cada uno con su serie; y en la pantalla del producto esas dos unidades ya no figuran disponibles.

- [ ] **Step 6: Borrar la venta de prueba**

Anularla desde la pantalla y verificar que las dos unidades volvieron a `EN_STOCK`.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/pages/ventas/VentaForm.jsx
git commit -m "feat: escribir numeros de serie nuevos en el carrito de ventas"
```

---

## Task 6: Varias series en una venta ya emitida

**Files:**
- Modify: `backend/controllers/ventas.Controller.js` (agregar dos handlers; `actualizarSerie` en l.1837 se conserva)
- Modify: `backend/routes/ventas.Routes.js:65-66`
- Modify: `backend/scripts/verificar-series-venta.js`

**Interfaces:**
- Consumes: `resolverSerieEscrita` (Task 4), `textoDeSeries` y `cupoDeLinea` (Task 3).
- Produces:
  - `POST /api/ventas/detalle/:id_detalle/series` con body `{ numero_serie }` o `{ id_serie }` → 201 `{ id_serie, numero_serie, series: [...] }`.
  - `DELETE /api/ventas/detalle/:id_detalle/series/:idSerie` → 200 `{ ok: true, borrada: boolean, numero_serie, series: [...] }`.
  - Las dos recalculan `venta_detalle.numero_serie` con `textoDeSeries` sobre las series que quedan.

**La línea no se parte.** Varias unidades apuntan a la misma fila vía `id_venta_detalle`, que ya es de muchos a uno.

- [ ] **Step 1: Agregar los casos al script**

- Línea de cantidad 2 en una venta `PAGADA`: agregar una serie escrita → 201, y `venta_detalle.numero_serie` queda con ese número.
- Agregar la segunda → 201, el texto queda `'A, B'`, la fila **sigue siendo una sola** de cantidad 2, y el total de la venta no cambió.
- Agregar una tercera → 400 (`cupoDeLinea` en 0).
- Quitar la escrita a mano → 200 con `borrada: true`, la unidad **desaparece** de `compra_detalle_series`, y el texto vuelve a quedar con la otra sola.
- Quitar una que vino de una compra → 200 con `borrada: false`, y la unidad vuelve a `EN_STOCK` en el depósito de la venta.
- Quitar una serie que no cuelga de esa línea → 404.
- Agregar en una venta `ANULADA` → 400.
- Bajar la cantidad de una línea de un borrador por debajo de las series enganchadas → la venta se guarda sin dejar ninguna unidad `VENDIDA` huérfana (Review Focus 4).

- [ ] **Step 2: Correrlo y ver el fallo**

Run: `cd backend && VERIFICAR_SERIES_OK=si CONTRASENA=... node scripts/verificar-series-venta.js`
Expected: FAIL — la ruta no existe, 404.

- [ ] **Step 3: Implementar `agregarSerieAVentaDetalle`**

Una transacción: `SELECT ... FROM venta_detalle vd JOIN ventas v ... WHERE vd.id_detalle = ? FOR UPDATE` (bloquea la línea y trae `cantidad`, `id_producto`, `id_deposito`, `estado` de la venta); 400 si la venta está `ANULADA` o `DEVUELTA`; contar las series ya enganchadas y 400 si `cupoDeLinea` da 0; resolver el número escrito con `resolverSerieEscrita` o usar el `id_serie` recibido; `marcarVendidaValidada`; releer las series de la línea y `UPDATE venta_detalle SET numero_serie = ?` con `textoDeSeries`; commit; `auditLog`.

- [ ] **Step 4: Implementar `quitarSerieDeVentaDetalle`**

Misma forma. Trae la unidad con `FOR UPDATE` y 404 si no cuelga de esa línea. Si es `origen='MANUAL'` y sin `id_detalle` de compra, `DELETE`; si no, `revertirVenta` al depósito de la venta. Recalcular el texto igual que arriba. `auditLog` con `'DELETE'` o `'UPDATE'` según el caso.

- [ ] **Step 5: Agregar las rutas y arreglar los permisos**

```js
const permisosSerieVenta = checkAnyPermission([
  ['crear_menor', 'ventas'], ['crear_mayor', 'ventas'], ['editar_borrador', 'ventas'],
]);
```

Usarlo en las dos rutas nuevas y **también** en las dos que ya existen (l.65-66), que hoy piden `['crear','ventas']` — un permiso que no está en la tabla y por lo tanto nunca matchea.

- [ ] **Step 6: Correr el script y verlo pasar**

Run: el mismo comando del Step 2.
Expected: todos los casos `ok`, `0 fallas`.

- [ ] **Step 7: Commit**

```bash
git add backend/controllers/ventas.Controller.js backend/routes/ventas.Routes.js backend/scripts/verificar-series-venta.js
git commit -m "feat: varias series por linea en una venta ya emitida"
```

---

## Task 7: La pantalla de la venta con varias series

**Files:**
- Modify: `frontend/src/pages/ventas/VentaDetalle.jsx` (bloque de series, l.569-610 en la tabla y l.754-790 en la tarjeta de celular)
- Modify: `frontend/src/services/ventas.service.js`

**Interfaces:**
- Consumes: `detalle[].series` (Task 2) y los dos endpoints del Task 6.
- Produces: `ventasService.agregarSerieVenta(idDetalle, payload)` y `ventasService.quitarSerieVenta(idDetalle, idSerie)`.

- [ ] **Step 1: Agregar los métodos al servicio**

```js
agregarSerieVenta: (idDetalle, payload) => api.post(`/ventas/detalle/${idDetalle}/series`, payload),
quitarSerieVenta:  (idDetalle, idSerie) => api.delete(`/ventas/detalle/${idDetalle}/series/${idSerie}`),
```

- [ ] **Step 2: Mostrar todas las series de la línea**

Donde hoy se muestra el chip único `Serie: {d.numero_serie}`, mapear `d.series` a un chip por unidad. Si `d.series` está vacío pero `d.numero_serie` tiene texto (las 3 filas viejas sin unidad detrás), mostrar ese texto como hoy, sin botón de quitar — no hay unidad que quitar.

- [ ] **Step 3: Agregar y quitar**

El `+ agregar serie` abre el campo de texto y, si hay series disponibles en el depósito de la venta, el desplegable — ya no limitado a `Number(d.cantidad) === 1`, sino habilitado mientras queden unidades sin serie en la línea. Cada chip de una unidad real gana un botón Quitar. Después de agregar o quitar, recargar la venta para que los totales y el resto de la pantalla queden al día.

- [ ] **Step 4: Pasar el eslint**

Run: `cd frontend && npx eslint src/pages/ventas/VentaDetalle.jsx`
Expected: los mismos 2 errores preexistentes de `setState` en un `useEffect` (l.259) y nada más. Comparar contra la línea de base como en el Task 5.

- [ ] **Step 5: Compilar**

Run: `cd frontend && npx vite build`
Expected: termina sin errores.

- [ ] **Step 6: Probar en el navegador contra la venta que originó todo esto**

En `VEN-202612-0001` (venta 523 es otra; esta es la de la COCINA, cantidad 2, Pagada): agregar dos series escritas, recargar la página, y comprobar que las dos siguen ahí, que la línea sigue siendo **una sola** de cantidad 2, y que el total no cambió. Quitar una y ver que el chip desaparece sin recargar.
Expected: tal cual lo descrito.

- [ ] **Step 7: Dejar la venta como estaba**

Quitar las dos series de prueba y verificar que no quedó ninguna unidad `VERIF-%` ni `VENDIDA` colgada.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/pages/ventas/VentaDetalle.jsx frontend/src/services/ventas.service.js
git commit -m "feat: cargar y quitar varias series desde el detalle de la venta"
```

---

## Task 8: El endpoint del buscador

**Files:**
- Modify: `backend/models/productoSeries.js` (agregar `buscarPorNumero`)
- Modify: `backend/controllers/inventario.Controller.js` (agregar `buscarSerie`)
- Modify: `backend/routes/inventario.Routes.js`
- Modify: `backend/scripts/verificar-series-venta.js`

**Interfaces:**
- Produces: `GET /api/inventario/series/buscar?numero=<texto>` → `{ exacto: boolean, resultados: [...] }`. Cada resultado:

```
{ id_serie, numero_serie, producto: { id_producto, nombre, codigo_interno, marca, modelo, color },
  estado: 'EN_STOCK' | 'EN_TRANSITO' | 'VENDIDA',
  deposito:      { id_deposito, nombre } | null,        // EN_STOCK
  transferencia: { numero, origen, destino, estado } | null,  // EN_TRANSITO
  venta:         { numero, fecha, id_venta,
                   cliente, vendedor, total,            // solo con permiso de ventas
                   devolucion: 'APROBADA' | 'PENDIENTE' | null } | null }
```

- [ ] **Step 1: Agregar los casos al script**

- Número exacto de una unidad `EN_STOCK` → un resultado, `exacto: true`, con depósito y sin bloque de venta.
- Número exacto de una unidad `VENDIDA` → `estado: 'VENDIDA'` y `venta.numero` correcto.
- Con un token que tiene permiso de inventario pero no de ventas → el bloque `venta` viene con `numero` y `fecha` pero **sin** `cliente`, `vendedor` ni `total`.
- Un número que existe en **dos productos distintos** → dos resultados (Review Focus 5).
- Un trozo del número que no matchea exacto → `exacto: false` y el resultado por "contiene".
- Buscar `'%'` → **no** devuelve todo: el comodín va escapado (Review Focus 5).
- Número inexistente → `resultados: []`.
- Una unidad vendida en una venta con devolución `APROBADA` → `venta.devolucion === 'APROBADA'`; con una `RECHAZADA` → `null`.

- [ ] **Step 2: Correrlo y ver el fallo**

Run: `cd backend && VERIFICAR_SERIES_OK=si CONTRASENA=... node scripts/verificar-series-venta.js`
Expected: FAIL — 404, la ruta no existe.

- [ ] **Step 3: Implementar `buscarPorNumero(db, { numero, limite = 20 })`**

Una consulta con los `LEFT JOIN` a producto, marca, depósito, transferencia y venta/cliente/usuario, filtrando `cds.numero_serie = ?`; si no hubo filas, una segunda con `LIKE` sobre el texto escapado (`\`, `%` y `_` precedidos de `\`, con `ESCAPE '\\'`) y `LIMIT`. **Sin ningún filtro por sucursal ni depósito.**

- [ ] **Step 4: Implementar `buscarSerie(req, res)`**

400 si `numero` viene vacío o con menos de 3 caracteres. Arma la respuesta y **recorta** `cliente`, `vendedor` y `total` cuando `req.ability.can('ver_todas','ventas')`, `can('ver_sucursal','ventas')` y `can('ver_propias','ventas')` son todos falsos — son los tres permisos de lectura de ventas que existen en la tabla.

- [ ] **Step 5: Agregar la ruta**

```js
router.get('/series/buscar',
  authMiddleware,
  checkAnyPermission([['ver', 'inventario'], ['ver_todos_depositos', 'inventario']]),
  ctrl.buscarSerie);
```

Tiene que ir **antes** de cualquier ruta `/:id` del mismo router para que no la capture.

- [ ] **Step 6: Correr el script y verlo pasar**

Run: el mismo comando del Step 2.
Expected: todos los casos `ok`, `0 fallas`.

- [ ] **Step 7: Commit**

```bash
git add backend/models/productoSeries.js backend/controllers/inventario.Controller.js backend/routes/inventario.Routes.js backend/scripts/verificar-series-venta.js
git commit -m "feat: endpoint para buscar una unidad por numero de serie"
```

---

## Task 9: La pantalla de búsqueda

**Files:**
- Create: `frontend/src/pages/inventario/BuscarSerie.jsx`
- Modify: `frontend/src/services/inventario.service.js`
- Modify: `frontend/src/App.jsx`
- Modify: `frontend/src/components/sidebar.jsx:96-100`

**Interfaces:**
- Consumes: `GET /api/inventario/series/buscar` (Task 8).

- [ ] **Step 1: Agregar el método al servicio**

```js
buscarSerie: (numero) => api.get('/inventario/series/buscar', { params: { numero } }),
```

- [ ] **Step 2: Escribir la pantalla**

Una casilla con autofoco y un botón, que busca con Enter. Los cuatro estados de resultado, con el estilo de tarjetas que ya usa `Kardex.jsx`:

- **Vendida**: producto, `VENDIDA` con la fecha y cuánto hace, cliente, venta con link a `/ventas/:id`, vendedor y depósito de salida. Si falta el permiso de ventas, solo número de venta y fecha.
- **En stock**: producto y depósito donde está.
- **En tránsito**: producto, entre qué depósitos y en qué transferencia, con link.
- **No encontrada**: *"No encontramos ese número. Puede que esa unidad todavía no tenga su número de serie cargado en el sistema."* — el texto tiene que dejar claro que puede ser un dato que falta, no un aparato ajeno.

Si `exacto` es `false`, un aviso arriba de los resultados de que son coincidencias parciales. Si hay más de un resultado, se listan todos.

El aviso de devolución, cuando corresponda: *"Esta venta tiene una devolución aprobada"* o *"…pendiente de aprobar"*, con la aclaración de que el sistema no sabe si volvió esta unidad en particular.

- [ ] **Step 3: Enchufar la ruta y el menú**

En `App.jsx`, `/inventario/buscar-serie` con el mismo guard de permiso que usa Stock. En `sidebar.jsx`, dentro del grupo Inventario y después de Kardex:

```js
{ label: 'Buscar serie', path: '/inventario/buscar-serie', icon: 'search', action: 'ver', subject: 'inventario', orAction: 'ver_todos_depositos' },
```

- [ ] **Step 4: Pasar el eslint**

Run: `cd frontend && npx eslint src/pages/inventario/BuscarSerie.jsx src/App.jsx src/components/sidebar.jsx`
Expected: sin errores.

- [ ] **Step 5: Compilar**

Run: `cd frontend && npx vite build`
Expected: termina sin errores.

- [ ] **Step 6: Probar los cuatro estados en el navegador**

Buscar: el número de una unidad en stock, el de una vendida, uno inexistente, y un trozo de un número para ver la caída a coincidencia parcial.
Expected: los cuatro resultados como los describe el Step 2, y el link a la venta abre la venta correcta.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/pages/inventario/BuscarSerie.jsx frontend/src/services/inventario.service.js frontend/src/App.jsx frontend/src/components/sidebar.jsx
git commit -m "feat: pantalla para buscar una unidad por numero de serie"
```
