# MCM incluye el bono del vendedor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el MCM de un producto sea `Real + Logística + Bono` en toda la aplicación, sin que el bono termine descontándose dos veces de la utilidad.

**Architecture:** La fórmula vive en un helper puro por lado (`frontend/src/utils/costos.js` y `backend/utils/costos.js`), que las pantallas usan para mostrar el número en vivo y el backend vuelve a aplicar al guardar. El campo MCM pasa a ser de solo lectura en las tres pantallas que lo exponen. Una migración recalcula los productos ya cargados.

**Tech Stack:** React 19 + Vite (ESM) en el frontend; Node/Express CommonJS en el backend; MariaDB 10.4. Sin framework de tests en el repo: los helpers puros se verifican con el runner integrado de Node (`node --test`), sin agregar dependencias.

**Spec:** `docs/superpowers/specs/2026-12-23-mcm-incluye-bono-design.md`

## Global Constraints

- `MCM = precio_real + costo_logistica + bono`, exactamente esos tres campos.
- `utilidad = precio_publico − costo_mcm`. La resta del bono por separado desaparece. Las dos cosas van juntas, nunca una sola.
- `margen = utilidad / costo_mcm × 100`, y vale `0` cuando `costo_mcm` es `0` (regla ya existente, no cambiarla).
- `productos.costo_total` es una columna generada `GENERATED ALWAYS AS (costo_mcm) STORED`: no se escribe nunca, se actualiza sola.
- La migración **no** modifica `precio_mayor` ni `precio_publico` de ningún producto.
- La importación de lista de precios (`herramientas.Controller.js`) **no se toca**: sigue tomando el MCM de la columna del Excel.
- Todo importe se redondea a 2 decimales, como el resto del sistema (`decimal(14,2)`).
- Migraciones nuevas van en `bd/` y se commitean con `git add -f` (el `.gitignore` excluye `*.sql`).
- Idioma de la interfaz: español rioplatense/boliviano, consistente con las pantallas existentes.

## Review Focus

Casos que la spec implica pero que ningún test de tarea ejercita, más probables primero:

1. **Producto con bono mayor que la utilidad** (bono 500, público 3600, real 3500): la utilidad pasa a ser negativa. Debe mostrarse en rojo, como ya hace el código, no romperse.
2. **Campos vacíos o no numéricos mientras se escribe** (el usuario borra "Real" y el input queda `''`): el MCM debe dar un número, no `NaN` en pantalla.
3. **Productos cuyo MCM hoy no coincide con Real + LOG** (7 en la base): la migración los pisa; debe quedar registro de cuáles eran para poder revisarlos.
4. **Llamada directa a la API con un `costo_mcm` inconsistente** (cliente viejo cacheado): el backend debe recalcularlo y guardar el correcto, no el recibido.
5. **Producto sin bono** (12 en la base): el MCM y la utilidad no deben cambiar de valor en absoluto respecto de hoy.

Cada uno tiene su test en la tarea que posee el código: 1, 2 y 5 en la Tarea 1; 4 en la Tarea 2; 3 en la Tarea 4.

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `frontend/src/utils/costos.js` (crear) | Fórmula del MCM y del resumen, para las pantallas |
| `frontend/src/utils/costos.test.js` (crear) | Tests del helper de frontend |
| `backend/utils/costos.js` (crear) | Misma fórmula del MCM, para validar al guardar |
| `backend/utils/costos.test.js` (crear) | Tests del helper de backend |
| `backend/controllers/productos.Controller.js` (modificar) | Recalcular el MCM al crear y al actualizar |
| `frontend/src/pages/productos/ProductoDetalle.jsx` (modificar) | MCM calculado y de solo lectura; resumen con el helper |
| `frontend/src/pages/productos/Productos.jsx` (modificar) | Ídem, en el alta de producto |
| `frontend/src/pages/compras/CompraForm.jsx` (modificar) | Ídem, en el alta rápida desde una compra |
| `bd/migracion_41_mcm_incluye_bono.sql` (crear) | Recalcular los productos existentes |

La fórmula queda duplicada entre frontend y backend a propósito: el repo no tiene paquete compartido, y son dos sumas. Los tests de ambos lados usan los mismos casos para que no se separen.

---

### Task 1: Helper de costos del frontend

**Files:**
- Create: `frontend/src/utils/costos.js`
- Test: `frontend/src/utils/costos.test.js`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `calcularMcm({ precio_real, costo_logistica, bono }) -> number` — suma los tres, tratando `''`/`null`/`undefined`/no numérico como `0`, redondeada a 2 decimales.
  - `calcularResumenCostos({ costo_mcm, precio_publico }) -> { costo_total: number, utilidad: number, margen: number }` — `costo_total` es el MCM; `utilidad = precio_publico − costo_total`; `margen` en porcentaje, `0` si `costo_total` es `0`.

- [ ] **Step 1: Escribir los tests que fallan**

```js
// frontend/src/utils/costos.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularMcm, calcularResumenCostos } from './costos.js';

test('el MCM suma real, logistica y bono', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 50 }), 3600);
});

test('el MCM trata los campos vacios como cero', () => {
  assert.equal(calcularMcm({ precio_real: '', costo_logistica: null, bono: undefined }), 0);
  assert.equal(calcularMcm({ precio_real: '3500', costo_logistica: '', bono: 'abc' }), 3500);
});

test('el MCM redondea a dos decimales', () => {
  assert.equal(calcularMcm({ precio_real: 10.005, costo_logistica: 0, bono: 0 }), 10.01);
});

test('un producto sin bono no cambia respecto de real mas logistica', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 0 }), 3550);
});

test('la utilidad no vuelve a restar el bono', () => {
  const r = calcularResumenCostos({ costo_mcm: 3600, precio_publico: 4100 });
  assert.equal(r.costo_total, 3600);
  assert.equal(r.utilidad, 500);
  assert.equal(Number(r.margen.toFixed(1)), 13.9);
});

test('la utilidad puede ser negativa', () => {
  const r = calcularResumenCostos({ costo_mcm: 4000, precio_publico: 3600 });
  assert.equal(r.utilidad, -400);
});

test('margen cero cuando el costo es cero', () => {
  assert.equal(calcularResumenCostos({ costo_mcm: 0, precio_publico: 100 }).margen, 0);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd frontend && node --test src/utils/costos.test.js`
Esperado: FAIL, no se puede resolver `./costos.js`.

- [ ] **Step 3: Implementar `calcularMcm` y `calcularResumenCostos` en `frontend/src/utils/costos.js`**

Módulo ESM con dos `export function`, siguiendo el estilo de los otros helpers de `src/utils/`. Un `toNum` interno resuelve la conversión y los no numéricos.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd frontend && node --test src/utils/costos.test.js`
Esperado: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/utils/costos.js frontend/src/utils/costos.test.js
git commit -m "feat: helper de costos con el MCM incluyendo el bono"
```

---

### Task 2: El backend recalcula el MCM al guardar

**Files:**
- Create: `backend/utils/costos.js`
- Test: `backend/utils/costos.test.js`
- Modify: `backend/controllers/productos.Controller.js` (`crearProducto` ~líneas 147-170, `actualizarProducto` ~líneas 211-236)

**Interfaces:**
- Consumes: nada de la Tarea 1 (otro módulo, otro formato).
- Produces: `calcularMcm({ precio_real, costo_logistica, bono }) -> number`, exportado con `module.exports`, con el mismo comportamiento que el del frontend.

- [ ] **Step 1: Escribir los tests que fallan**

```js
// backend/utils/costos.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calcularMcm } = require('./costos');

test('el MCM suma real, logistica y bono', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 50 }), 3600);
});

test('el MCM trata los campos vacios como cero', () => {
  assert.equal(calcularMcm({ precio_real: '', costo_logistica: null, bono: undefined }), 0);
});

test('el MCM redondea a dos decimales', () => {
  assert.equal(calcularMcm({ precio_real: 10.005, costo_logistica: 0, bono: 0 }), 10.01);
});

test('ignora un costo_mcm recibido desde afuera', () => {
  assert.equal(calcularMcm({ precio_real: 100, costo_logistica: 0, bono: 0, costo_mcm: 99999 }), 100);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && node --test utils/costos.test.js`
Esperado: FAIL, no se encuentra el módulo `./costos`.

- [ ] **Step 3: Implementar `calcularMcm` en `backend/utils/costos.js`**

CommonJS, mismo contrato que el del frontend.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && node --test utils/costos.test.js`
Esperado: PASS, 4 tests.

- [ ] **Step 5: Usar el helper en `crearProducto` y `actualizarProducto`**

En ambos, el `costo_mcm` que llega en el body se descarta y se reemplaza por `calcularMcm({ precio_real, costo_logistica, bono })` antes del INSERT/UPDATE. `precio_mayor` no se toca: sigue llegando del cliente como hasta hoy.

- [ ] **Step 6: Verificar que el backend arranca y que el endpoint recalcula**

Run: `cd backend && node -e "require('./controllers/productos.Controller.js'); console.log('controller OK')"`
Esperado: imprime `controller OK`. (La línea `Access denied for user ''@'localhost'` es ruido conocido al cargar el módulo fuera del entorno de la app.)

Después, con el backend levantado, un `PUT /api/productos/:id` con `costo_mcm: 99999` y `precio_real: 100, costo_logistica: 0, bono: 0` debe dejar `costo_mcm = 100` en la base, no `99999`.

- [ ] **Step 7: Commit**

```bash
git add backend/utils/costos.js backend/utils/costos.test.js backend/controllers/productos.Controller.js
git commit -m "feat: el backend recalcula el MCM al crear y actualizar un producto"
```

---

### Task 3: Las tres pantallas calculan el MCM y lo muestran de solo lectura

**Files:**
- Modify: `frontend/src/pages/productos/ProductoDetalle.jsx` (`handleChange` ~96-103, resumen en edición ~135-136, resumen en lectura ~1090-1091, input MCM ~323-325)
- Modify: `frontend/src/pages/productos/Productos.jsx` (input MCM ~585, resumen ~597-599, `handleChange`)
- Modify: `frontend/src/pages/compras/CompraForm.jsx` (input MCM ~1593, `setNp`)

**Interfaces:**
- Consumes: `calcularMcm` y `calcularResumenCostos` de `frontend/src/utils/costos.js` (Tarea 1).
- Produces: nada que otra tarea use.

- [ ] **Step 1: `ProductoDetalle.jsx` — recalcular el MCM también cuando cambia el bono**

Hoy el `if` de `handleChange` sólo dispara con `precio_real` y `costo_logistica`, y suma esos dos. Pasa a disparar también con `bono` y a usar `calcularMcm`. El `precio_mayor` sigue copiando el MCM, según lo decidido.

- [ ] **Step 2: `ProductoDetalle.jsx` — usar `calcularResumenCostos` en los dos resúmenes**

El de edición (sobre `form`) y el de lectura (sobre `producto`). Ambos dejan de restar `bono` por separado.

- [ ] **Step 3: `ProductoDetalle.jsx` — el input de MCM pasa a `readOnly`**

Con el mismo estilo apagado que usan los campos no editables de esa pantalla, y una ayuda debajo: `Se calcula solo: Real + Logística + Bono`.

- [ ] **Step 4: `Productos.jsx` — mismo tratamiento en el alta**

`handleChange` recalcula el MCM cuando cambia `precio_real`, `costo_logistica` o `bono`; el input queda `readOnly` con la misma ayuda; el resumen usa `calcularResumenCostos`.

- [ ] **Step 5: `CompraForm.jsx` — mismo tratamiento en el alta rápida**

`setNp` recalcula `costo_mcm` cuando cambia alguno de los tres campos; el input queda `readOnly` con la misma ayuda. Esta pantalla no tiene resumen, así que no hay nada más que tocar.

- [ ] **Step 6: Verificar lint y comportamiento en el navegador**

Run: `cd frontend && npx eslint src/utils/costos.js src/pages/productos/ProductoDetalle.jsx src/pages/productos/Productos.jsx src/pages/compras/CompraForm.jsx`
Esperado: exit 0.

En el navegador, sobre la cocina ABBA AG202-3TC (Real 3500, LOG 50, Bono 50): el MCM muestra **3600**, Costo total **Bs 3.600,00**, Utilidad **Bs 500,00**, Margen **13.9%**. Borrar el campo Real deja el MCM en **100**, nunca `NaN`.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/pages/productos/ProductoDetalle.jsx frontend/src/pages/productos/Productos.jsx frontend/src/pages/compras/CompraForm.jsx
git commit -m "feat: el MCM se calcula solo e incluye el bono en las tres pantallas"
```

---

### Task 4: Migración que recalcula los productos existentes

**Files:**
- Create: `bd/migracion_41_mcm_incluye_bono.sql`

**Interfaces:**
- Consumes: nada.
- Produces: nada que el código use.

- [ ] **Step 1: Dejar registro de los productos cuyo MCM hoy no sigue la fórmula vieja**

Antes de recalcular, la migración crea `productos_mcm_respaldo_41` con `id_producto, precio_real, costo_logistica, bono, costo_mcm, precio_mayor` de **todos** los productos, más una columna `coincidia_formula_vieja TINYINT` que vale 1 cuando `ABS(costo_mcm − (precio_real + costo_logistica)) < 0.01`. Así quedan identificados los 7 que fueron ajustados a mano y el respaldo permite volver atrás.

- [ ] **Step 2: Recalcular**

```sql
UPDATE productos SET costo_mcm = ROUND(precio_real + costo_logistica + bono, 2);
```

Sin `WHERE`: la decisión fue recalcular todos. `costo_total` se actualiza solo por ser columna generada. `precio_mayor` y `precio_publico` no se tocan.

- [ ] **Step 3: Aplicar la migración en local y verificar**

Run:
```bash
/c/xampp/mysql/bin/mysql -u root bd_electrodomesticos < bd/migracion_41_mcm_incluye_bono.sql
/c/xampp/mysql/bin/mysql -u root -e "SELECT COUNT(*) AS descuadrados FROM productos WHERE ABS(costo_mcm - ROUND(precio_real + costo_logistica + bono, 2)) >= 0.01; SELECT COUNT(*) AS respaldados, SUM(coincidia_formula_vieja = 0) AS ajustados_a_mano FROM productos_mcm_respaldo_41;" bd_electrodomesticos
```
Esperado: `descuadrados` = 0; `respaldados` = 386; `ajustados_a_mano` = 7.

- [ ] **Step 4: Verificar que `costo_total` siguió al MCM y que los precios no se movieron**

Run:
```bash
/c/xampp/mysql/bin/mysql -u root -e "SELECT COUNT(*) AS costo_total_desalineado FROM productos WHERE ABS(costo_total - costo_mcm) >= 0.01; SELECT COUNT(*) AS precios_cambiados FROM productos p JOIN productos_mcm_respaldo_41 r USING (id_producto) WHERE ABS(p.precio_mayor - r.precio_mayor) >= 0.01;" bd_electrodomesticos
```
Esperado: ambos 0.

- [ ] **Step 5: Commit**

```bash
git add -f bd/migracion_41_mcm_incluye_bono.sql
git commit -m "feat: migracion que recalcula el MCM con el bono incluido"
```

---

## Qué verificar al final, antes de dar por cerrado

- Un producto **sin** bono muestra exactamente los mismos números que antes del cambio.
- El reporte de lista de precios y cualquier pantalla que muestre `costo_total` siguen cuadrando (la columna generada los arrastra sola).
- `bash deploy.sh --skip-catalogo` en el VPS aplica la migración 41 por sí solo; no hace falta correr SQL a mano.
- Avisarle al cliente que su Excel de lista de precios también tiene que empezar a traer el MCM con el bono incluido, porque la importación toma ese número tal cual.
