import { useState, useEffect, Fragment } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { comprasService } from '../../services/compras.service';
import { proveedoresService } from '../../services/proveedores.service';
import { descargarCompraPDF } from './CompraImprimir';
import { usePermission }   from '../../hooks/usePermission';
import { useEmpresa }      from '../../contexts/EmpresaContext';
import { hoyLocal }        from '../../utils/fechaLocal';
import { comprimirImagen } from '../../utils/comprimirImagen';

// Tope del backend (multer) para las imágenes de compras. Las fotos se
// comprimen antes de subirlas, así que en la práctica nunca se llega.
const MAX_IMAGEN_BYTES = 10 * 1024 * 1024;

const BACKEND = import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '');
const buildFileUrl = url => !url ? null : (url.startsWith('http') ? url : BACKEND + url);

const fmtFecha = s => s ? new Date(s).toLocaleDateString('es-BO') : '—';
const fmtDT    = s => s ? new Date(s).toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const fmtMonto = n => Number(n ?? 0).toLocaleString('es-BO', { minimumFractionDigits: 2 });
const fmtNum   = n => Number(n ?? 0).toLocaleString('es-BO', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
// Las columnas DATE llegan serializadas como ISO en UTC ("2026-11-12T04:00:00.000Z"),
// así que para rellenar un <input type="date"> hay que leer el día en hora local,
// no cortar la cadena: cortarla adelanta o atrasa un día según el huso.
const aISODate = s => {
  if (!s) return '';
  // El backend también devuelve la fecha ya en "YYYY-MM-DD" (respuesta de
  // guardado). Pasarla por new Date() la leería como UTC medianoche y en
  // Bolivia (UTC-4) restaría un día, así que se devuelve tal cual.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Para una fecha que ya es "YYYY-MM-DD": new Date() la interpretaría como UTC
// medianoche y en Bolivia (UTC-4) mostraría el día anterior.
const fmtFechaISO = iso => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}/${y}`;
};
const specLinea = d => [d.marca_nombre && `Marca: ${d.marca_nombre}`, d.modelo && `Mod: ${d.modelo}`, d.color && `Color: ${d.color}`, d.capacidad && `Cap: ${d.capacidad}`].filter(Boolean).join('  ·  ');

const ESTADO_BADGE = {
  PRE_PEDIDO: { label: 'Pre-pedido', cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400' },
  POR_LLEGAR: { label: 'Por llegar', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' },
  CONFIRMADO: { label: 'Confirmado', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400' },
  PARCIAL:    { label: 'Parcial',    cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' },
  RECIBIDO:   { label: 'Recibido',   cls: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  ANULADO:    { label: 'Anulado',    cls: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' },
};

// Incluye CONTADO_PREVENTA solo para mostrar el badge de compras viejas ya
// guardadas con ese valor combinado; ya no es seleccionable para compras
// nuevas (reemplazado por CONTADO y PREVENTA por separado).
const ESTADO_PAGO_BADGE = {
  PRE_PEDIDO:        { label: 'Pre-pedido',        cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400' },
  CONTADO_PREVENTA:  { label: 'Contado / Pre-venta', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400' },
  CONTADO:           { label: 'Contado',           cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400' },
  PREVENTA:          { label: 'Pre-venta',         cls: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400' },
  CONSIGNACION:      { label: 'Consignación',      cls: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/30 dark:text-fuchsia-400' },
  PAGADO:            { label: 'Pagado',            cls: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  PARCIAL_ACTA:      { label: 'Parcial a cuenta',  cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' },
  RESERVADO:         { label: 'Reservado',         cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400' },
};

// Opciones seleccionables al aprobar una compra nueva (sin el valor legacy combinado).
const ESTADO_PAGO_OPCIONES = Object.entries(ESTADO_PAGO_BADGE).filter(([k]) => k !== 'CONTADO_PREVENTA');

const CUOTA_BADGE = {
  PENDIENTE: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
  PARCIAL:   'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  PAGADA:    'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  VENCIDA:   'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
};

const fieldCls = 'w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent text-zinc-900 dark:text-white';
const labelCls = 'block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1';

const thCls = 'px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 whitespace-nowrap';

// ── Campo editable: N° de factura del proveedor ────────────────────────────────
function FacturaProvCell({ id, value, editable, onSaved }) {
  const [edit,    setEdit]    = useState(false);
  const [val,     setVal]     = useState(value ?? '');
  const [saving,  setSaving]  = useState(false);
  const [errLocal, setErrLocal] = useState('');

  if (!edit) {
    return (
      <div>
        <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-0.5">Factura prov.</p>
        {editable ? (
          <button
            onClick={() => { setVal(value ?? ''); setErrLocal(''); setEdit(true); }}
            className="font-medium text-left leading-snug underline decoration-dashed underline-offset-2 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
          >
            {value || <span className="text-zinc-400 dark:text-zinc-500 italic font-normal">Sin registrar — click para agregar</span>}
          </button>
        ) : (
          <p className="font-medium text-zinc-900 dark:text-white leading-snug">{value || '—'}</p>
        )}
      </div>
    );
  }

  const guardar = async () => {
    setSaving(true); setErrLocal('');
    try {
      await onSaved(id, val.trim());
      setEdit(false);
    } catch (err) {
      setErrLocal(err.response?.data?.error ?? 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-0.5">Factura prov.</p>
      <div className="flex items-center gap-1">
        <input
          type="text" value={val} onChange={e => setVal(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') guardar(); if (e.key === 'Escape') setEdit(false); }}
          placeholder="Nº de factura" autoFocus disabled={saving}
          className="w-32 px-2 py-1 rounded-lg border border-amber-400 text-sm bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:outline-none"
        />
        <button onClick={guardar} disabled={saving} className="text-green-500 hover:text-green-400 font-bold text-xs">✓</button>
        <button onClick={() => setEdit(false)} disabled={saving} className="text-zinc-400 hover:text-zinc-300 text-xs">✕</button>
      </div>
      {errLocal && <p className="text-xs text-red-500 mt-1">{errLocal}</p>}
    </div>
  );
}

// ── Miniatura clicable que abre la imagen ampliada en un visor (en vez de
//    navegar a la URL del archivo, que el service worker del PWA intercepta) ──
function ImagenAmpliable({ url, alt, className }) {
  const [abierta, setAbierta] = useState(false);
  if (!url) return null;
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className="shrink-0">
        <img src={url} alt={alt} className={className} />
      </button>
      {abierta && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setAbierta(false)}
        >
          <button
            onClick={() => setAbierta(false)}
            className="absolute top-4 right-4 text-white/80 hover:text-white text-2xl leading-none transition-colors"
          >
            ×
          </button>
          <img src={url} alt={alt} className="max-w-full max-h-full rounded-lg object-contain" />
        </div>
      )}
    </>
  );
}

// ── Imagen de factura / nota de venta del proveedor ────────────────────────────
function FacturaImagenUpload({ id, url, editable, onSubir, onEliminar }) {
  const [subiendo,   setSubiendo]   = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [err,        setErr]        = useState('');
  const ocupado = subiendo || eliminando;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubiendo(true); setErr('');
    try {
      const comprimida = await comprimirImagen(file);
      if (comprimida.size > MAX_IMAGEN_BYTES) {
        setErr('La imagen no puede pesar más de 10 MB');
        return;
      }
      await onSubir(id, comprimida);
    } catch (error) {
      setErr(error?.response?.data?.error ?? 'Error al subir la imagen');
    } finally {
      setSubiendo(false);
    }
  };

  const handleEliminar = async () => {
    if (!window.confirm('¿Eliminar la foto de la factura? Esta acción no se puede deshacer.')) return;
    setEliminando(true); setErr('');
    try {
      await onEliminar(id);
    } catch (error) {
      setErr(error?.response?.data?.error ?? 'Error al eliminar la imagen');
    } finally {
      setEliminando(false);
    }
  };

  return (
    <div>
      <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-0.5">Foto de factura / nota de venta</p>
      <div className="flex items-center gap-2">
        {url ? (
          <ImagenAmpliable url={url} alt="Factura" className="w-12 h-12 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
        ) : (
          <span className="text-zinc-400 dark:text-zinc-500 italic text-sm">Sin imagen</span>
        )}
        {editable && (
          <label className={`text-xs font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline ${ocupado ? 'opacity-50 pointer-events-none' : ''}`}>
            {subiendo ? 'Subiendo…' : (url ? 'Cambiar' : '+ Tomar foto / subir')}
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={handleFile} disabled={ocupado} />
          </label>
        )}
        {editable && url && (
          <button
            type="button"
            onClick={handleEliminar}
            disabled={ocupado}
            className="text-xs font-semibold text-red-500 hover:underline disabled:opacity-50"
          >
            {eliminando ? 'Eliminando…' : 'Eliminar'}
          </button>
        )}
      </div>
      {editable && <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">JPG, PNG o WEBP · se comprime al subir (máx. 10 MB)</p>}
      {err && <p className="text-xs text-red-500 mt-1">{err}</p>}
    </div>
  );
}

// ── Fecha de llegada de lo que falta de una línea ─────────────────────────────
// Cada producto de una compra puede llegar en una fecha distinta, e incluso un
// mismo producto puede quedar con unidades pendientes después de una recepción
// parcial. Esta celda es la que deja anotar cuándo llega ese pendiente.
function FechaLlegadaCell({ idCompra, idDetalle, valor, pendiente, editable, onGuardado, compact = false }) {
  const [editando, setEditando] = useState(false);
  const [draft,    setDraft]    = useState(aISODate(valor));
  const [guardando, setGuardando] = useState(false);
  const [err,      setErr]      = useState('');

  // Lo ya recibido por completo no tiene nada que esperar.
  if (pendiente <= 0) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;

  const abrir = () => { setDraft(aISODate(valor)); setErr(''); setEditando(true); };

  const guardar = async () => {
    setGuardando(true);
    setErr('');
    try {
      const { data } = await comprasService.actualizarFechaLlegadaDetalle(idCompra, idDetalle, draft || null);
      onGuardado(idDetalle, data.fecha_estim_llegada);
      setEditando(false);
    } catch (e) {
      setErr(e?.response?.data?.error ?? 'No se pudo guardar la fecha');
    } finally {
      setGuardando(false);
    }
  };

  if (editando) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <input type="date" value={draft} disabled={guardando}
            onChange={e => setDraft(e.target.value)}
            className="px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400 text-zinc-900 dark:text-white" />
          <button onClick={guardar} disabled={guardando} title="Guardar"
            className="px-2 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-zinc-900 text-xs font-semibold disabled:opacity-50 transition-colors">
            {guardando ? '…' : '✓'}
          </button>
          <button onClick={() => { setEditando(false); setErr(''); }} disabled={guardando} title="Cancelar"
            className="px-2 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-500 text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors">
            ✕
          </button>
        </div>
        {err && <p className="text-[10px] text-red-500">{err}</p>}
      </div>
    );
  }

  // Una fecha prometida que ya pasó y sigue pendiente es justamente lo que el
  // encargado necesita ver de un vistazo.
  const iso = aISODate(valor);
  const atrasada = iso && iso < hoyLocal();
  const texto = iso ? fmtFechaISO(iso) : (editable ? '+ Fecha' : 'Sin fecha');
  const color = !iso ? 'text-zinc-400 dark:text-zinc-500'
    : atrasada ? 'text-red-500 dark:text-red-400 font-semibold'
    : 'text-zinc-700 dark:text-zinc-300';

  if (!editable) return <span className={`${color} ${compact ? 'text-xs' : ''}`}>{texto}</span>;

  return (
    <button onClick={abrir} title="Cambiar la fecha de llegada"
      className={`${color} ${compact ? 'text-xs' : ''} hover:underline decoration-dotted underline-offset-2 transition-colors`}>
      {texto}{atrasada && ' ⚠'}
    </button>
  );
}

// ── Imagen del producto recibido (por línea de detalle) ───────────────────────
function ImagenDetalleUpload({ id, idDetalle, url, editable, onSubir, compact = false }) {
  const [subiendo, setSubiendo] = useState(false);
  const [err,      setErr]      = useState('');

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubiendo(true); setErr('');
    try {
      const comprimida = await comprimirImagen(file);
      if (comprimida.size > MAX_IMAGEN_BYTES) {
        setErr('La imagen no puede pesar más de 10 MB');
        return;
      }
      await onSubir(id, idDetalle, comprimida);
    } catch (error) {
      setErr(error?.response?.data?.error ?? 'Error al subir la imagen');
    } finally {
      setSubiendo(false);
    }
  };

  const inputEl = (
    <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFile} disabled={subiendo} />
  );

  if (compact) {
    return (
      <div className="flex flex-col items-center gap-1 w-16 mx-auto text-center">
        {url ? (
          <ImagenAmpliable url={url} alt="Producto recibido" className="w-11 h-11 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
        ) : (
          <div className="w-11 h-11 rounded-lg border border-dashed border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-300 dark:text-zinc-600 text-[9px] leading-tight">
            Sin foto
          </div>
        )}
        {editable && (
          <label className={`text-[10px] font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline ${subiendo ? 'opacity-50 pointer-events-none' : ''}`}>
            {subiendo ? '…' : (url ? 'Cambiar' : '+ Foto')}
            {inputEl}
          </label>
        )}
        {err && <p className="text-[9px] text-red-500 leading-tight">{err}</p>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      {url ? (
        <ImagenAmpliable url={url} alt="Producto recibido" className="w-9 h-9 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
      ) : (
        <span className="text-zinc-300 dark:text-zinc-600 text-xs italic">Sin foto</span>
      )}
      {editable && (
        <label className={`text-[11px] font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap ${subiendo ? 'opacity-50 pointer-events-none' : ''}`}>
          {subiendo ? 'Subiendo…' : (url ? 'Cambiar' : '+ Foto')}
          {inputEl}
        </label>
      )}
      {err && <p className="text-[10px] text-red-500">{err}</p>}
    </div>
  );
}

// ── Números de serie por unidad recibida (uno por unidad, con foto opcional) ──
function SeriesDetalle({ series = [], maxCantidad, editable, onAgregar, onEditar, onEliminar }) {
  const [modalAbierto, setModalAbierto] = useState(false);
  const [numeroSerie,  setNumeroSerie]  = useState('');
  const [file,         setFile]         = useState(null);
  const [guardando,    setGuardando]    = useState(false);
  const [err,          setErr]          = useState('');
  const [editandoId,   setEditandoId]   = useState(null);
  const [editValor,    setEditValor]    = useState('');
  const [editFile,     setEditFile]     = useState(null);
  const [guardandoEdit, setGuardandoEdit] = useState(false);
  const [fotoAmpliada, setFotoAmpliada] = useState(null); // url de la foto en visor de pantalla completa, o null
  const [paginaSeries, setPaginaSeries] = useState(1);
  const POR_PAGINA_SERIES = 9;

  if (maxCantidad <= 0) return null;
  const puedeAgregar = editable && series.length < maxCantidad;
  // Clamp en el render (no en un effect): si se eliminó una serie y la
  // página actual quedó vacía, se recalcula a partir de `series` sin
  // necesitar un setState adicional disparado por un efecto.
  const totalPaginasSeries = Math.max(1, Math.ceil(series.length / POR_PAGINA_SERIES));
  const paginaSeriesActual = Math.min(paginaSeries, totalPaginasSeries);

  const agregar = async () => {
    if (!numeroSerie.trim()) return setErr('Ingresá el número de serie');
    setGuardando(true); setErr('');
    try {
      await onAgregar(numeroSerie.trim(), file);
      setNumeroSerie(''); setFile(null);
      setPaginaSeries(Math.ceil((series.length + 1) / POR_PAGINA_SERIES));
    } catch (e) {
      setErr(e?.response?.data?.error ?? 'Error al guardar');
    } finally {
      setGuardando(false);
    }
  };

  const iniciarEdicion = (s) => {
    setEditandoId(s.id_serie);
    setEditValor(s.numero_serie);
    setEditFile(null);
    setErr('');
  };

  const guardarEdicion = async (idSerie) => {
    if (!editValor.trim()) return setErr('Ingresá el número de serie');
    setGuardandoEdit(true); setErr('');
    try {
      await onEditar(idSerie, editValor.trim(), editFile);
      setEditandoId(null); setEditFile(null);
    } catch (e) {
      setErr(e?.response?.data?.error ?? 'Error al editar');
    } finally {
      setGuardandoEdit(false);
    }
  };

  return (
    <>
      {series.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {series.map(s => (
            <span key={s.id_serie}
              className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
              {s.numero_serie}
            </span>
          ))}
        </div>
      )}
      <button
        type="button" onClick={() => setModalAbierto(true)}
        className={`mt-1.5 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
          series.length > 0
            ? 'border border-zinc-300 dark:border-zinc-600 text-zinc-600 dark:text-zinc-300 hover:border-yellow-500 hover:text-yellow-700 dark:hover:text-yellow-400'
            : 'border border-dashed border-yellow-500/60 text-yellow-700 dark:text-yellow-400 hover:bg-yellow-50 dark:hover:bg-yellow-400/10 hover:border-yellow-500'
        }`}
      >
        {series.length > 0 ? `Ver series y fotos (${series.length}/${maxCantidad})` : `+ Agregar N° de serie (0/${maxCantidad})`}
      </button>

      {modalAbierto && (
        <Modal titulo="Números de serie" onClose={() => { setModalAbierto(false); setErr(''); }}>
          <div className="space-y-4">
            {series.length > 0 ? (
              <div className="space-y-2">
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                {series.slice((paginaSeriesActual - 1) * POR_PAGINA_SERIES, paginaSeriesActual * POR_PAGINA_SERIES).map(s => {
                  const url = buildFileUrl(s.imagen_url);
                  const editandoEsta = editandoId === s.id_serie;
                  return (
                    <div key={s.id_serie} className="relative flex flex-col items-center">
                      {editable && !editandoEsta && (
                        <button onClick={async () => {
                          setErr('');
                          // El backend rechaza (409) borrar una unidad vendida,
                          // en tránsito o reservada por una transferencia.
                          try { await onEliminar(s.id_serie); }
                          catch (e) { setErr(e?.response?.data?.error ?? 'Error al eliminar'); }
                        }}
                          className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-zinc-700 text-white text-xs leading-none flex items-center justify-center hover:bg-red-500 transition-colors">
                          ×
                        </button>
                      )}
                      {url ? (
                        <img src={url} alt="N° serie" className="w-20 h-20 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
                      ) : (
                        <div className="w-20 h-20 rounded-lg border border-dashed border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-300 dark:text-zinc-600 text-[10px] text-center">
                          Sin foto
                        </div>
                      )}
                      {editandoEsta ? (
                        <div className="mt-1.5 flex flex-col items-center gap-1 w-full">
                          <input type="text" value={editValor} onChange={e => setEditValor(e.target.value)}
                            disabled={guardandoEdit} autoFocus
                            className="w-full px-1.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-mono text-center bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-400" />
                          <label className={`text-[10px] font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline ${guardandoEdit ? 'opacity-50 pointer-events-none' : ''}`}>
                            {editFile ? 'Foto nueva ✓' : (url ? 'Cambiar foto' : 'Agregar imagen')}
                            <input type="file" accept="image/*" capture="environment" className="hidden" disabled={guardandoEdit}
                              onChange={async e => {
                                const f = e.target.files?.[0];
                                setEditFile(f ? await comprimirImagen(f) : null);
                              }} />
                          </label>
                          <div className="flex gap-1.5">
                            <button onClick={() => guardarEdicion(s.id_serie)} disabled={guardandoEdit}
                              className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 hover:underline disabled:opacity-50">
                              {guardandoEdit ? 'Guardando…' : 'Guardar'}
                            </button>
                            <button onClick={() => { setEditandoId(null); setEditFile(null); }} disabled={guardandoEdit}
                              className="text-[10px] text-zinc-400 hover:underline disabled:opacity-50">
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-1.5 flex flex-col items-center gap-0.5">
                          <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300 text-center break-all">
                            {s.numero_serie}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {url && (
                              <button onClick={() => setFotoAmpliada(url)}
                                className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0">
                                Ver foto
                              </button>
                            )}
                            {editable && (
                              <button onClick={() => iniciarEdicion(s)}
                                className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 hover:underline shrink-0">
                                Editar
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {series.length > POR_PAGINA_SERIES && (
                <div className="flex items-center justify-between pt-1">
                  <button onClick={() => setPaginaSeries(p => Math.max(1, p - 1))} disabled={paginaSeriesActual === 1}
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 disabled:opacity-30 disabled:cursor-not-allowed hover:underline">
                    ← Anterior
                  </button>
                  <span className="text-xs text-zinc-400 dark:text-zinc-500">
                    Página {paginaSeriesActual} / {totalPaginasSeries}
                  </span>
                  <button onClick={() => setPaginaSeries(p => Math.min(totalPaginasSeries, p + 1))}
                    disabled={paginaSeriesActual >= totalPaginasSeries}
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 disabled:opacity-30 disabled:cursor-not-allowed hover:underline">
                    Siguiente →
                  </button>
                </div>
              )}
              </div>
            ) : (
              <p className="text-sm text-zinc-400 text-center py-4">Todavía no se registró ningún número de serie.</p>
            )}

            {puedeAgregar && (
              <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                <input type="text" value={numeroSerie} onChange={e => setNumeroSerie(e.target.value)}
                  placeholder="N° de serie" disabled={guardando}
                  className="flex-1 min-w-[140px] px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-400" />
                <label className={`text-xs font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline ${guardando ? 'opacity-50 pointer-events-none' : ''}`}>
                  {file ? 'Foto ✓' : 'Agregar imagen'}
                  <input type="file" accept="image/*" capture="environment" className="hidden" disabled={guardando}
                    onChange={async e => {
                      const f = e.target.files?.[0];
                      setFile(f ? await comprimirImagen(f) : null);
                    }} />
                </label>
                <button onClick={agregar} disabled={guardando}
                  className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-zinc-900 text-xs font-semibold disabled:opacity-50 transition-colors">
                  {guardando ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            )}
            {err && <p className="text-xs text-red-500">{err}</p>}
          </div>
        </Modal>
      )}

      {fotoAmpliada && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setFotoAmpliada(null)}
        >
          <button
            onClick={() => setFotoAmpliada(null)}
            className="absolute top-4 right-4 text-white/80 hover:text-white text-2xl leading-none transition-colors"
          >
            ×
          </button>
          <img src={fotoAmpliada} alt="Foto del número de serie" className="max-w-full max-h-full rounded-lg object-contain" />
        </div>
      )}
    </>
  );
}

// ── Modal base ────────────────────────────────────────────────────────────────
function Modal({ titulo, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl w-full max-w-lg border border-zinc-200 dark:border-zinc-700">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <h3 className="text-base font-bold text-zinc-900 dark:text-white">{titulo}</h3>
          <button onClick={onClose} className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white text-xl leading-none transition-colors">×</button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

// ── Modal Confirmar ───────────────────────────────────────────────────────────
function ModalConfirmar({ onConfirm, onClose, loading, error, proveedor, onCreditoActualizado }) {
  const { puede } = usePermission();
  const [form, setForm] = useState({ condicion_pago: 'CONTADO', dias_credito: '30', num_cuotas: '1' });
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const [editandoCredito, setEditandoCredito] = useState(false);
  const [credForm,        setCredForm]        = useState({ permite_credito: false, limite_credito: '', dias_credito: '' });
  const [credError,       setCredError]       = useState('');
  const [credGuardando,   setCredGuardando]   = useState(false);

  const puedeEditarCredito = puede('dar_credito', 'proveedores') || puede('modificar_limite', 'proveedores');

  const abrirEditarCredito = () => {
    if (!proveedor) return;
    setCredForm({
      permite_credito: Boolean(proveedor.permite_credito),
      limite_credito: proveedor.limite_credito ?? '',
      dias_credito: proveedor.plazo_credito_dias ?? '',
    });
    setCredError('');
    setEditandoCredito(true);
  };

  const guardarCredito = async () => {
    setCredError('');
    const { permite_credito, limite_credito, dias_credito } = credForm;
    if (permite_credito && !(Number(limite_credito) >= 0)) {
      return setCredError('Ingresá un límite de crédito válido');
    }
    setCredGuardando(true);
    try {
      const res = await proveedoresService.updateCredito(proveedor.id_proveedor, {
        permite_credito,
        limite_credito: Number(limite_credito) || 0,
        dias_credito: Number(dias_credito) || 0,
      });
      onCreditoActualizado?.(res.data.credito);
      setEditandoCredito(false);
    } catch (err) {
      setCredError(err.response?.data?.error ?? 'Error al actualizar el crédito');
    } finally {
      setCredGuardando(false);
    }
  };

  return (
    <Modal titulo="Confirmar pedido → Por llegar" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Condición de pago</label>
          <select value={form.condicion_pago} onChange={e => setF('condicion_pago', e.target.value)} className={fieldCls}>
            <option value="CONTADO">Contado</option>
            <option value="CREDITO">Crédito</option>
          </select>
        </div>
        {form.condicion_pago === 'CREDITO' && (
          <>
            <div>
              <label className={labelCls}>Días de crédito</label>
              <input type="number" min="1" value={form.dias_credito}
                onChange={e => setF('dias_credito', e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls}>Número de cuotas</label>
              <input type="number" min="1" max="24" value={form.num_cuotas}
                onChange={e => setF('num_cuotas', e.target.value)} className={fieldCls} />
            </div>

            {proveedor && (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className={`text-xs ${proveedor.permite_credito ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
                    {proveedor.permite_credito
                      ? `Crédito: Bs ${fmtMonto(proveedor.limite_credito)} · Saldo: Bs ${fmtMonto(proveedor.saldo_actual)}`
                      : 'El proveedor no tiene habilitado el crédito'}
                  </span>
                  {puedeEditarCredito && !editandoCredito && (
                    <button type="button" onClick={abrirEditarCredito}
                      className="text-xs text-yellow-600 dark:text-yellow-400 hover:underline">
                      ✎ Habilitar / editar crédito
                    </button>
                  )}
                </div>

                {editandoCredito && (
                  <div className="mt-2.5 space-y-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none w-fit">
                      <input type="checkbox" checked={credForm.permite_credito}
                        onChange={e => setCredForm(p => ({ ...p, permite_credito: e.target.checked }))}
                        className="w-4 h-4 rounded accent-yellow-400" />
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Habilitar crédito</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className={labelCls}>Límite de crédito</label>
                        <input type="number" min={0} step="0.01" value={credForm.limite_credito}
                          onChange={e => setCredForm(p => ({ ...p, limite_credito: e.target.value }))}
                          className={fieldCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Días de crédito</label>
                        <input type="number" min={0} value={credForm.dias_credito}
                          onChange={e => setCredForm(p => ({ ...p, dias_credito: e.target.value }))}
                          className={fieldCls} />
                      </div>
                    </div>
                    {credError && <p className="text-xs text-red-500 flex items-center gap-1.5"><span>⚠</span> {credError}</p>}
                    <div className="flex gap-2">
                      <button type="button" onClick={guardarCredito} disabled={credGuardando}
                        className="flex-1 py-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-500 disabled:opacity-60 text-zinc-900 font-semibold text-xs transition-colors">
                        {credGuardando ? 'Guardando…' : 'Guardar'}
                      </button>
                      <button type="button" onClick={() => setEditandoCredito(false)}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-600 dark:text-zinc-300">
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button onClick={() => onConfirm(form)} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
            {loading ? 'Confirmando…' : 'Confirmar'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Corregir condición de pago (pedido ya confirmado) ───────────────────
function ModalCondicionPago({ compra, onConfirm, onClose, loading, error, onCreditoActualizado }) {
  const { puede } = usePermission();
  const [form, setForm] = useState({
    condicion_pago: compra.condicion_pago,
    dias_credito: compra.dias_credito || '30',
    num_cuotas: '1',
  });
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const [editandoCredito, setEditandoCredito] = useState(false);
  const [credForm,        setCredForm]        = useState({ permite_credito: false, limite_credito: '', dias_credito: '' });
  const [credError,       setCredError]       = useState('');
  const [credGuardando,   setCredGuardando]   = useState(false);

  const puedeEditarCredito = puede('dar_credito', 'proveedores') || puede('modificar_limite', 'proveedores');

  const abrirEditarCredito = () => {
    setCredForm({
      permite_credito: Boolean(compra.proveedor_permite_credito),
      limite_credito: compra.proveedor_limite_credito ?? '',
      dias_credito: compra.proveedor_plazo_credito_dias ?? '',
    });
    setCredError('');
    setEditandoCredito(true);
  };

  const guardarCredito = async () => {
    setCredError('');
    const { permite_credito, limite_credito, dias_credito } = credForm;
    if (permite_credito && !(Number(limite_credito) >= 0)) {
      return setCredError('Ingresá un límite de crédito válido');
    }
    setCredGuardando(true);
    try {
      const res = await proveedoresService.updateCredito(compra.id_proveedor, {
        permite_credito,
        limite_credito: Number(limite_credito) || 0,
        dias_credito: Number(dias_credito) || 0,
      });
      onCreditoActualizado?.(res.data.credito);
      setEditandoCredito(false);
    } catch (err) {
      setCredError(err.response?.data?.error ?? 'Error al actualizar el crédito');
    } finally {
      setCredGuardando(false);
    }
  };

  return (
    <Modal titulo="Corregir condición de pago" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Esta compra ya fue confirmada. Como todavía no se registró ningún pago,
          podés corregir la condición de pago sin problema.
        </p>
        <div>
          <label className={labelCls}>Condición de pago</label>
          <select value={form.condicion_pago} onChange={e => setF('condicion_pago', e.target.value)} className={fieldCls}>
            <option value="CONTADO">Contado</option>
            <option value="CREDITO">Crédito</option>
          </select>
        </div>
        {form.condicion_pago === 'CREDITO' && (
          <>
            <div>
              <label className={labelCls}>Días de crédito</label>
              <input type="number" min="1" value={form.dias_credito}
                onChange={e => setF('dias_credito', e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls}>Número de cuotas</label>
              <input type="number" min="1" max="24" value={form.num_cuotas}
                onChange={e => setF('num_cuotas', e.target.value)} className={fieldCls} />
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`text-xs ${compra.proveedor_permite_credito ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
                  {compra.proveedor_permite_credito
                    ? `Crédito: Bs ${fmtMonto(compra.proveedor_limite_credito)} · Saldo: Bs ${fmtMonto(compra.proveedor_saldo_actual)}`
                    : 'El proveedor no tiene habilitado el crédito'}
                </span>
                {puedeEditarCredito && !editandoCredito && (
                  <button type="button" onClick={abrirEditarCredito}
                    className="text-xs text-yellow-600 dark:text-yellow-400 hover:underline">
                    ✎ Habilitar / editar crédito
                  </button>
                )}
              </div>

              {editandoCredito && (
                <div className="mt-2.5 space-y-2.5">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none w-fit">
                    <input type="checkbox" checked={credForm.permite_credito}
                      onChange={e => setCredForm(p => ({ ...p, permite_credito: e.target.checked }))}
                      className="w-4 h-4 rounded accent-yellow-400" />
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Habilitar crédito</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className={labelCls}>Límite de crédito</label>
                      <input type="number" min={0} step="0.01" value={credForm.limite_credito}
                        onChange={e => setCredForm(p => ({ ...p, limite_credito: e.target.value }))}
                        className={fieldCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Días de crédito</label>
                      <input type="number" min={0} value={credForm.dias_credito}
                        onChange={e => setCredForm(p => ({ ...p, dias_credito: e.target.value }))}
                        className={fieldCls} />
                    </div>
                  </div>
                  {credError && <p className="text-xs text-red-500 flex items-center gap-1.5"><span>⚠</span> {credError}</p>}
                  <div className="flex gap-2">
                    <button type="button" onClick={guardarCredito} disabled={credGuardando}
                      className="flex-1 py-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-500 disabled:opacity-60 text-zinc-900 font-semibold text-xs transition-colors">
                      {credGuardando ? 'Guardando…' : 'Guardar'}
                    </button>
                    <button type="button" onClick={() => setEditandoCredito(false)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-600 dark:text-zinc-300">
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button onClick={() => onConfirm(form)} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
            {loading ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Recibir ─────────────────────────────────────────────────────────────
function ModalRecibir({ detalle, depositos, fechaPedido, onConfirm, onClose, loading, error }) {
  const pendientes = detalle.filter(d => Number(d.cantidad_recibida) < Number(d.cantidad));
  const [recs, setRecs] = useState(() =>
    pendientes.map(d => ({
      id_detalle: d.id_detalle,
      id_producto: d.id_producto,
      cantidad_recibida: +(Number(d.cantidad) - Number(d.cantidad_recibida)).toFixed(4),
      codigo_barras: d.codigo_barras || (d.id_producto != null ? `BC${String(d.id_producto).padStart(8, '0')}` : ''),
      barras_existente: !!d.codigo_barras,
    }))
  );
  const [obs, setObs] = useState('');
  // Sin preselección a propósito: una recepción parcial puede ir a un depósito
  // distinto al de la compra, y un valor ya puesto se confirma sin mirarlo.
  const [idDeposito, setIdDeposito] = useState('');
  // La llegada suele registrarse uno o dos días después, así que la fecha es
  // editable: hoy por defecto, nunca futura ni anterior al pedido.
  const HOY = hoyLocal();
  const [fecha, setFecha] = useState(HOY);

  const setRec    = (idx, val) => setRecs(prev => prev.map((r, i) => i === idx ? { ...r, cantidad_recibida: val } : r));
  const setBarras = (idx, val) => setRecs(prev => prev.map((r, i) => i === idx ? { ...r, codigo_barras: val }   : r));

  return (
    <Modal titulo="Recibir mercadería" onClose={onClose}>
      <div className="space-y-4">
        {pendientes.length === 0 ? (
          <p className="text-sm text-zinc-500">Todos los productos ya fueron recibidos.</p>
        ) : (
          <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
            {pendientes.map((d, idx) => {
              const maxPend = +(Number(d.cantidad) - Number(d.cantidad_recibida)).toFixed(4);
              return (
                <div key={d.id_detalle} className="bg-zinc-50 dark:bg-zinc-800 rounded-xl p-3">
                  <p className="text-sm font-medium text-zinc-900 dark:text-white">{d.producto}</p>
                  {specLinea(d) && <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{specLinea(d)}</p>}
                  <p className="text-[11px] font-mono text-zinc-400 mb-2">{d.codigo_interno}</p>
                  <div className="flex items-start gap-3">
                    <div className="flex-1">
                      <p className="text-[11px] text-zinc-400 mb-1">
                        Pedido: {fmtNum(d.cantidad)} · Recibido: {fmtNum(d.cantidad_recibida)} · Pendiente: <span className="font-semibold text-orange-500">{fmtNum(maxPend)}</span>
                      </p>
                      <input type="number" min="0" max={maxPend} step="1"
                        value={recs[idx]?.cantidad_recibida ?? 0}
                        onChange={e => setRec(idx, Number(e.target.value))}
                        className={fieldCls} />
                    </div>
                    <span className="text-xs text-zinc-400 mt-7 whitespace-nowrap">{d.unidad_codigo}</span>
                  </div>
                  <div className="mt-2">
                    <p className="text-[11px] text-zinc-400 mb-1">Código de barras</p>
                    {recs[idx]?.barras_existente ? (
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs px-2 py-1 rounded bg-zinc-200 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300">
                          {recs[idx].codigo_barras}
                        </span>
                        <span className="text-[10px] text-blue-500">del proveedor</span>
                      </div>
                    ) : (
                      <input type="text"
                        value={recs[idx]?.codigo_barras ?? ''}
                        onChange={e => setBarras(idx, e.target.value)}
                        placeholder="Escanear o dejar generado"
                        className="w-full px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-amber-400 text-zinc-900 dark:text-white" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div>
          <label className={labelCls}>Fecha de la recepción</label>
          <input type="date" value={fecha} max={HOY} min={fechaPedido || undefined}
            onChange={e => setFecha(e.target.value)} className={fieldCls} />
          <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
            Cambiala si la mercadería llegó un día anterior
          </p>
        </div>
        <div>
          <label className={labelCls}>Depósito destino de esta recepción</label>
          <select value={idDeposito} onChange={e => setIdDeposito(e.target.value)} className={fieldCls}>
            <option value="">— Seleccionar —</option>
            {depositos.filter(d => d.activo).map(d => (
              <option key={d.id_deposito} value={d.id_deposito}>
                {d.sucursal_nombre} — {d.nombre}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Observaciones</label>
          <input type="text" value={obs} onChange={e => setObs(e.target.value)} className={fieldCls} />
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button
            onClick={() => onConfirm({
              id_deposito: idDeposito,
              fecha,
              recepciones: recs.map(({ id_detalle, cantidad_recibida }) => ({ id_detalle, cantidad_recibida })),
              observaciones: obs,
              codigos_barras: recs
                .filter(r => r.id_producto != null && r.codigo_barras?.trim())
                .map(({ id_producto, codigo_barras }) => ({ id_producto, codigo_barras })),
            })}
            disabled={loading || pendientes.length === 0 || !idDeposito}
            className="flex-1 px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
            {loading ? 'Guardando…' : 'Confirmar recepción'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Pagar ───────────────────────────────────────────────────────────────
function ModalPagar({ cuotas, monedas, saldoPendiente, onConfirm, onClose, loading, error }) {
  const HOY = hoyLocal();
  const cuotasPendientes = cuotas.filter(c => c.estado !== 'PAGADA').sort((a, b) => a.numero_cuota - b.numero_cuota);
  const cuotaSugerida = cuotasPendientes[0] ?? null;
  const [form, setForm] = useState({
    metodo_pago: 'EFECTIVO', id_moneda: '', tipo_cambio: '1',
    monto: String(+Number(cuotaSugerida ? cuotaSugerida.monto : saldoPendiente).toFixed(2)),
    id_cuota: cuotaSugerida ? String(cuotaSugerida.id_cuota) : '',
    numero_referencia: '', observaciones: '', fecha: HOY,
  });
  const [comprobanteFile, setComprobanteFile] = useState(null);
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const seleccionarCuota = (id_cuota) => {
    const cuota = cuotasPendientes.find(c => String(c.id_cuota) === id_cuota);
    setForm(p => ({
      ...p,
      id_cuota,
      monto: cuota ? String(+Number(cuota.monto).toFixed(2)) : String(+Number(saldoPendiente).toFixed(2)),
    }));
  };
  const METODOS = ['EFECTIVO', 'TRANSFERENCIA', 'QR', 'CHEQUE', 'TARJETA', 'OTRO'];

  return (
    <Modal titulo="Registrar pago" onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Método de pago</label>
            <select value={form.metodo_pago} onChange={e => setF('metodo_pago', e.target.value)} className={fieldCls}>
              {METODOS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Fecha</label>
            <input type="date" value={form.fecha} onChange={e => setF('fecha', e.target.value)} className={fieldCls} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Moneda</label>
            <select value={form.id_moneda} onChange={e => setF('id_moneda', e.target.value)} className={fieldCls}>
              <option value="">— Seleccionar —</option>
              {monedas.map(m => <option key={m.id_moneda} value={m.id_moneda}>{m.codigo}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Monto (saldo: {fmtMonto(saldoPendiente)})</label>
            <input type="number" min="0.01" max={saldoPendiente} step="0.01" value={form.monto}
              onChange={e => setF('monto', e.target.value)} className={fieldCls} />
          </div>
        </div>
        {cuotasPendientes.length > 0 && (
          <div>
            <label className={labelCls}>Aplicar a cuota</label>
            <select value={form.id_cuota} onChange={e => seleccionarCuota(e.target.value)} className={fieldCls}>
              <option value="">Sin cuota específica</option>
              {cuotasPendientes.map(c => (
                <option key={c.id_cuota} value={c.id_cuota}>
                  Cuota {c.numero_cuota} — {fmtFecha(c.fecha_vencimiento)} — {fmtMonto(c.monto)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className={labelCls}>Nº referencia / comprobante</label>
          <input type="text" value={form.numero_referencia}
            onChange={e => setF('numero_referencia', e.target.value)} className={fieldCls} />
        </div>
        <div>
          <label className={labelCls}>Observaciones</label>
          <input type="text" value={form.observaciones}
            onChange={e => setF('observaciones', e.target.value)} className={fieldCls} />
        </div>
        <div>
          <label className={labelCls}>Foto del comprobante / recibo</label>
          <div className="flex items-center gap-2">
            {comprobanteFile ? (
              <img src={URL.createObjectURL(comprobanteFile)} alt="Comprobante" className="w-12 h-12 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
            ) : (
              <span className="text-zinc-400 dark:text-zinc-500 italic text-sm">Sin foto</span>
            )}
            <label className="text-xs font-semibold cursor-pointer text-amber-600 dark:text-amber-400 hover:underline">
              {comprobanteFile ? 'Cambiar' : '+ Tomar foto / subir'}
              <input type="file" accept="image/*" capture="environment" className="hidden"
                onChange={async e => {
                  const f = e.target.files?.[0];
                  setComprobanteFile(f ? await comprimirImagen(f) : null);
                }} />
            </label>
          </div>
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button onClick={() => onConfirm(form, comprobanteFile)} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
            {loading ? 'Guardando…' : 'Registrar pago'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Editar Cuota ────────────────────────────────────────────────────────
function ModalEditarCuota({ cuota, onConfirm, onClose, loading, error }) {
  const [form, setForm] = useState({
    fecha_vencimiento: cuota.fecha_vencimiento?.slice(0, 10) ?? '',
    monto: String(+Number(cuota.monto).toFixed(2)),
  });
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));

  return (
    <Modal titulo={`Editar cuota #${cuota.numero_cuota}`} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Fecha de vencimiento</label>
          <input type="date" value={form.fecha_vencimiento}
            onChange={e => setF('fecha_vencimiento', e.target.value)} className={fieldCls} />
        </div>
        <div>
          <label className={labelCls}>Monto</label>
          <input type="number" min="0.01" step="0.01" value={form.monto}
            onChange={e => setF('monto', e.target.value)} className={fieldCls} />
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          <button onClick={() => onConfirm(form)} disabled={loading}
            className="flex-1 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-zinc-900 text-sm font-semibold disabled:opacity-50 transition-colors">
            {loading ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Componente principal ──────────────────────────────────────────────────────
export default function CompraDetalle() {
  const { id }    = useParams();
  const navigate  = useNavigate();
  const { puede } = usePermission();
  const { empresa, logoUrl } = useEmpresa();

  const [data,         setData]        = useState(null);
  const [monedas,      setMonedas]     = useState([]);
  const [depositos,    setDepositos]   = useState([]);
  const [cargando,     setCargando]    = useState(true);
  const [tab,          setTab]         = useState('productos');
  const [modal,        setModal]       = useState(null);
  const [cuotaEditar,  setCuotaEditar] = useState(null);
  const [saving,       setSaving]      = useState(false);
  const [modalErr,     setModalErr]    = useState('');
  const [descargando,  setDescargando] = useState(false);
  const [motivoAnular, setMotivoAnular] = useState('');
  const [estadoPagoSel, setEstadoPagoSel] = useState('');

  const cargar = async () => {
    setCargando(true);
    try {
      const res = await comprasService.getOne(id);
      setData(res.data);
    } catch { /* silencioso */ }
    finally { setCargando(false); }
  };

  useEffect(() => {
    // No se llama a cargar() acá: su setCargando(true) inicial se ejecutaría
    // sincrónicamente dentro del efecto. `cargando` ya arranca en `true`
    // (useState(true)), así que para la carga inicial alcanza con pedir los
    // datos y recién tocar el estado después del await / dentro del .then().
    (async () => {
      try {
        const res = await comprasService.getOne(id);
        setData(res.data);
      } catch { /* silencioso */ }
      finally { setCargando(false); }
    })();
    comprasService.getFormData().then(r => {
      setMonedas(r.data.monedas ?? []);
      setDepositos(r.data.depositos ?? []);
    }).catch(() => {});
  }, []); // eslint-disable-line

  const fechaLlegadaGuardada = (idDetalle, fecha) => {
    setData(prev => ({
      ...prev,
      detalle: prev.detalle.map(d => d.id_detalle === idDetalle ? { ...d, fecha_estim_llegada: fecha } : d),
    }));
  };

  const subirImagenDetalle = async (idCompra, idDetalle, file) => {
    const { data: res } = await comprasService.subirImagenDetalle(idCompra, idDetalle, file);
    setData(prev => ({
      ...prev,
      detalle: prev.detalle.map(d => d.id_detalle === idDetalle ? { ...d, imagen_url: res.imagen_url } : d),
    }));
  };

  const agregarSerie = async (idDetalle, numeroSerie, file) => {
    const { data: res } = await comprasService.agregarSerieDetalle(id, idDetalle, numeroSerie, file);
    setData(prev => ({
      ...prev,
      detalle: prev.detalle.map(d => d.id_detalle === idDetalle ? { ...d, series: [...(d.series ?? []), res] } : d),
    }));
  };

  const editarSerie = async (idDetalle, idSerie, numeroSerie, file) => {
    const { data: res } = await comprasService.editarSerieDetalle(id, idDetalle, idSerie, numeroSerie, file);
    setData(prev => ({
      ...prev,
      detalle: prev.detalle.map(d => d.id_detalle === idDetalle
        ? { ...d, series: (d.series ?? []).map(s => s.id_serie === idSerie ? { ...s, numero_serie: res.numero_serie, imagen_url: res.imagen_url } : s) }
        : d),
    }));
  };

  const eliminarSerie = async (idDetalle, idSerie) => {
    await comprasService.eliminarSerieDetalle(id, idDetalle, idSerie);
    setData(prev => ({
      ...prev,
      detalle: prev.detalle.map(d => d.id_detalle === idDetalle ? { ...d, series: (d.series ?? []).filter(s => s.id_serie !== idSerie) } : d),
    }));
  };

  const openModal  = m => { setModalErr(''); setModal(m); };
  const closeModal = () => { setModal(null); setModalErr(''); setMotivoAnular(''); setEstadoPagoSel(''); };

  const runAction = async (fn) => {
    setSaving(true);
    setModalErr('');
    try {
      await fn();
      closeModal();
      cargar();
    } catch (e) {
      setModalErr(e?.response?.data?.error ?? 'Error al procesar la acción');
    } finally {
      setSaving(false);
    }
  };

  const handleRecibir = async (payload) => {
    setSaving(true);
    setModalErr('');
    try {
      await comprasService.recibir(id, payload);
      setModal(null);
      const productosRecibidos = payload.recepciones
        .filter(r => Number(r.cantidad_recibida) > 0)
        .map(r => {
          const det = detalle.find(d => d.id_detalle === r.id_detalle);
          return {
            nombre: det?.producto || '', codigo_interno: det?.codigo_interno || '',
            marca: det?.marca_nombre, modelo: det?.modelo, color: det?.color, capacidad: det?.capacidad,
            series: det?.series, copias: 1,
          };
        })
        .filter(p => p.codigo_interno);
      cargar();
      if (productosRecibidos.length > 0) {
        navigate(`/compras/${id}/etiquetas`, { state: { etiquetas: productosRecibidos } });
      }
    } catch (e) {
      setModalErr(e?.response?.data?.error ?? 'Error al recibir mercadería');
    } finally {
      setSaving(false);
    }
  };

  if (cargando) return (
    <div className="flex items-center justify-center gap-2.5 py-20 text-sm text-zinc-400">
      <span className="w-4 h-4 border-2 border-zinc-200 border-t-amber-400 rounded-full animate-spin" />
      Cargando…
    </div>
  );
  if (!data) return (
    <div className="flex items-center justify-center py-20 text-zinc-400 text-sm">Compra no encontrada</div>
  );

  const { compra, detalle, cuotas, pagos, recepciones = [] } = data;
  const badge = ESTADO_BADGE[compra.estado] ?? { label: compra.estado, cls: 'bg-zinc-100 text-zinc-600' };

  const puedeEditar        = puede('editar_pre_pedido',  'compras') && compra.estado === 'PRE_PEDIDO';
  const puedeAprobar       = puede('aprobar',            'compras') && compra.estado === 'PRE_PEDIDO';
  const puedeConfirmar     = puede('confirmar_pedido',   'compras') && ['PRE_PEDIDO', 'CONFIRMADO'].includes(compra.estado);
  const puedeCorregirCondPago = puede('confirmar_pedido', 'compras')
    && ['POR_LLEGAR', 'PARCIAL', 'RECIBIDO'].includes(compra.estado)
    && Number(compra.saldo_pendiente) === Number(compra.total);
  const puedeRecibir       = (puede('recibir', 'compras') || puede('recibir_parcial', 'compras')) && ['POR_LLEGAR', 'PARCIAL'].includes(compra.estado);
  const puedePagar         = puede('pagar',              'compras') && compra.estado !== 'ANULADO' && Number(compra.saldo_pendiente) > 0;
  const puedeAnular        = puede('anular',             'compras') && !['RECIBIDO', 'ANULADO'].includes(compra.estado);
  const puedeAnulPago      = puede('anular_pago',        'compras');
  const puedeVerCostos     = puede('ver_costos',         'compras');
  const puedeGestionCuotas = puede('gestionar_cuotas',   'compras');
  const puedeImprimir      = puede('imprimir',           'compras');
  const puedeEditarFactura = (puede('editar_pre_pedido', 'compras') || puede('recibir', 'compras') || puede('recibir_parcial', 'compras'))
    && compra.estado !== 'ANULADO';
  // Mismos permisos que la factura, pero una compra ya RECIBIDA no tiene nada
  // pendiente que programar (el backend también lo rechaza).
  const puedeEditarFechaLlegada = puedeEditarFactura && compra.estado !== 'RECIBIDO';

  // El encabezado resume lo que falta: la fecha más próxima entre los ítems que
  // todavía tienen pendiente. Si ninguno tiene fecha propia, cae a la del pedido.
  // Cuando quedan varias fechas distintas se avisa, para que nadie lea esa
  // única fecha como si fuera la de toda la compra.
  const fechasPendientes = [...new Set(
    detalle
      .filter(d => Number(d.cantidad) - Number(d.cantidad_recibida) > 0 && d.fecha_estim_llegada)
      .map(d => aISODate(d.fecha_estim_llegada))
      .filter(Boolean)
  )].sort();
  const etiquetaProximaLlegada = fechasPendientes.length === 0
    ? fmtFecha(compra.fecha_estim_llegada)
    : fechasPendientes.length === 1
      ? fmtFechaISO(fechasPendientes[0])
      : `${fmtFechaISO(fechasPendientes[0])} (+${fechasPendientes.length - 1} fecha${fechasPendientes.length > 2 ? 's' : ''} más)`;

  const etiquetasDisponibles = detalle.filter(d => d.codigo_interno);

  const handleReimprimirEtiquetas = () => {
    navigate(`/compras/${id}/etiquetas`, {
      state: {
        etiquetas: etiquetasDisponibles.map(d => ({
          nombre: d.producto,
          detalle: d.producto_detalle,
          codigo_interno: d.codigo_interno,
          marca: d.marca_nombre, modelo: d.modelo, color: d.color, capacidad: d.capacidad,
          series: d.series,
          copias: 1,
        })),
      },
    });
  };

  return (
    <div className="space-y-5">

      {/* Modales */}
      {modal === 'aprobar' && (
        <Modal titulo="Aprobar compra" onClose={closeModal}>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-4">
            ¿Aprobar <span className="font-mono font-semibold text-zinc-900 dark:text-white">{compra.numero}</span>?
            El pedido pasará a estado <span className="font-semibold text-indigo-600 dark:text-indigo-400">Confirmado</span> y podrá ser enviado al proveedor.
          </p>
          <div className="mb-4">
            <label className={labelCls}>Estado de pago / reserva (opcional)</label>
            <select value={estadoPagoSel} onChange={e => setEstadoPagoSel(e.target.value)} className={fieldCls}>
              <option value="">— Sin especificar —</option>
              {ESTADO_PAGO_OPCIONES.map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <p className="text-xs text-zinc-400 mt-1">Solo queda como etiqueta informativa, no cambia el flujo de aprobación.</p>
          </div>
          {modalErr && <p className="text-sm text-red-500 mb-3">{modalErr}</p>}
          <div className="flex gap-3">
            <button onClick={closeModal} disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
              Cancelar
            </button>
            <button onClick={() => runAction(() => comprasService.aprobar(id, estadoPagoSel ? { estado_pago: estadoPagoSel } : undefined))} disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
              {saving ? 'Aprobando…' : 'Aprobar'}
            </button>
          </div>
        </Modal>
      )}
      {modal === 'confirmar' && (
        <ModalConfirmar loading={saving} error={modalErr} onClose={closeModal}
          onConfirm={form => runAction(() => comprasService.confirmar(id, form))}
          proveedor={{
            id_proveedor: compra.id_proveedor,
            permite_credito: compra.proveedor_permite_credito,
            limite_credito: compra.proveedor_limite_credito,
            saldo_actual: compra.proveedor_saldo_actual,
            plazo_credito_dias: compra.proveedor_plazo_credito_dias,
          }}
          onCreditoActualizado={credito => setData(prev => ({
            ...prev,
            compra: {
              ...prev.compra,
              proveedor_permite_credito: credito.permite_credito,
              proveedor_limite_credito: credito.limite_credito,
              proveedor_saldo_actual: credito.saldo_actual,
              proveedor_plazo_credito_dias: credito.plazo_credito_dias,
            },
          }))} />
      )}
      {modal === 'condicionPago' && (
        <ModalCondicionPago compra={compra} loading={saving} error={modalErr} onClose={closeModal}
          onConfirm={form => runAction(() => comprasService.actualizarCondicionPago(id, form))}
          onCreditoActualizado={credito => setData(prev => ({
            ...prev,
            compra: {
              ...prev.compra,
              proveedor_permite_credito: credito.permite_credito,
              proveedor_limite_credito: credito.limite_credito,
              proveedor_saldo_actual: credito.saldo_actual,
              proveedor_plazo_credito_dias: credito.plazo_credito_dias,
            },
          }))} />
      )}
      {modal === 'recibir' && (
        <ModalRecibir detalle={detalle} depositos={depositos}
          fechaPedido={aISODate(compra.fecha_pedido)}
          loading={saving} error={modalErr}
          onClose={closeModal} onConfirm={handleRecibir} />
      )}
      {modal === 'pagar' && (
        <ModalPagar cuotas={cuotas} monedas={monedas} saldoPendiente={compra.saldo_pendiente}
          loading={saving} error={modalErr} onClose={closeModal}
          onConfirm={(form, comprobanteFile) => runAction(() => comprasService.createPago(id, {
            ...form,
            id_cuota:  form.id_cuota  ? Number(form.id_cuota)  : undefined,
            id_moneda: form.id_moneda ? Number(form.id_moneda) : undefined,
            monto:     Number(form.monto),
          }, comprobanteFile))} />
      )}
      {modal === 'anular' && (
        <Modal titulo="Anular compra" onClose={closeModal}>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-4">
            ¿Confirmas la anulación de <span className="font-mono font-semibold text-zinc-900 dark:text-white">{compra.numero}</span>?
            Esta acción no puede deshacerse.
          </p>
          <label className="block text-sm font-semibold text-red-700 dark:text-red-400 mb-1">Motivo de anulación</label>
          <textarea
            value={motivoAnular}
            onChange={e => setMotivoAnular(e.target.value)}
            rows={2}
            placeholder="Describe el motivo..."
            className="w-full border border-red-200 dark:border-red-800/40 rounded-xl px-3 py-2 text-sm bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-400 resize-none mb-3"
          />
          {modalErr && <p className="text-sm text-red-500 mb-3">{modalErr}</p>}
          <div className="flex gap-3">
            <button onClick={closeModal} disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
              Cancelar
            </button>
            <button onClick={() => runAction(() => comprasService.anular(id, { motivo: motivoAnular }))} disabled={saving || !motivoAnular.trim()}
              className="flex-1 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors">
              {saving ? 'Anulando…' : 'Sí, anular'}
            </button>
          </div>
        </Modal>
      )}
      {cuotaEditar && (
        <ModalEditarCuota cuota={cuotaEditar} loading={saving} error={modalErr}
          onClose={() => { setCuotaEditar(null); setModalErr(''); }}
          onConfirm={form => runAction(async () => {
            await comprasService.actualizarCuota(id, cuotaEditar.id_cuota, form);
            setCuotaEditar(null);
          })} />
      )}

      {/* Cabecera */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <button onClick={() => navigate('/compras')}
              className="mt-1 text-sm text-zinc-400 hover:text-amber-500 dark:hover:text-amber-400 transition-colors whitespace-nowrap">
              ← Compras
            </button>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-500 dark:text-amber-400 mb-0.5">
                Orden de compra
              </p>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-bold font-mono text-zinc-900 dark:text-white">{compra.numero}</h1>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${badge.cls}`}>
                  {badge.label}
                </span>
                {compra.estado_pago && ESTADO_PAGO_BADGE[compra.estado_pago] && (
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${ESTADO_PAGO_BADGE[compra.estado_pago].cls}`}>
                    💳 {ESTADO_PAGO_BADGE[compra.estado_pago].label}
                  </span>
                )}
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-0.5">{compra.proveedor_nombre}</p>
            </div>
          </div>

          {/* Acciones */}
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {puedeEditar && (
              <button onClick={() => navigate(`/compras/${id}/editar`)}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Editar
              </button>
            )}
            {puedeAprobar && (
              <button onClick={() => openModal('aprobar')}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors">
                Aprobar
              </button>
            )}
            {puedeConfirmar && (
              <button onClick={() => openModal('confirmar')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors">
                Confirmar pedido
              </button>
            )}
            {puedeRecibir && (
              <button onClick={() => openModal('recibir')}
                className="px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors">
                Recibir mercadería
              </button>
            )}
            {puedePagar && (
              <button onClick={() => openModal('pagar')}
                className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-500 text-zinc-900 text-sm font-semibold transition-colors">
                Registrar pago
              </button>
            )}
            {etiquetasDisponibles.length > 0 && (
              <button onClick={handleReimprimirEtiquetas}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Etiquetas
              </button>
            )}
            {puedeImprimir && (
              <button onClick={() => navigate(`/compras/${id}/imprimir`)}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Imprimir
              </button>
            )}
            {puedeImprimir && (
              <button
                disabled={descargando}
                onClick={async () => {
                  setDescargando(true);
                  try { await descargarCompraPDF(id, empresa, logoUrl); }
                  finally { setDescargando(false); }
                }}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50">
                {descargando ? 'Generando…' : 'Comprobante PDF'}
              </button>
            )}
            {puedeAnular && (
              <button onClick={() => openModal('anular')}
                className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 text-sm hover:bg-red-50 dark:hover:bg-red-900/10 transition-colors">
                Anular
              </button>
            )}
          </div>
        </div>
      </div>

      {compra.motivo_anulacion && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-red-500 dark:text-red-400 mb-0.5">Motivo de anulación</p>
          <p className="text-sm text-red-700 dark:text-red-300">{compra.motivo_anulacion}</p>
        </div>
      )}

      {/* Info general + Totales */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:divide-x lg:divide-zinc-100 lg:dark:divide-zinc-800">

          {/* Datos del pedido */}
          <div className="flex-1 p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 mb-3">
              Datos del pedido
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 text-sm">
              {[
                ['Proveedor',      compra.proveedor_nombre],
                ['Sucursal',       compra.sucursal_nombre],
                ['Depósito sugerido', compra.deposito_nombre],
                ['Moneda',         `${compra.moneda_codigo} (TC: ${compra.tipo_cambio})`],
                ['Procedencia',    compra.procedencia || '—'],
                ['Fecha pedido',   fmtFecha(compra.fecha_pedido)],
                ['Est. llegada',   etiquetaProximaLlegada],
                ['Fecha recep.',   fmtFecha(compra.fecha_recepcion)],
                ['Creado por',     `${compra.crea_nombres} ${compra.crea_apellidos}`],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-0.5">{label}</p>
                  <p className="font-medium text-zinc-900 dark:text-white leading-snug">{value}</p>
                </div>
              ))}
              <div>
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-0.5">Cond. de pago</p>
                <p className="font-medium text-zinc-900 dark:text-white leading-snug">
                  {compra.condicion_pago + (compra.condicion_pago === 'CREDITO' ? ` · ${compra.dias_credito} días` : '')}
                  {puedeCorregirCondPago && (
                    <button onClick={() => openModal('condicionPago')}
                      className="ml-1.5 text-xs text-amber-600 dark:text-amber-400 hover:underline align-middle">
                      ✎ Corregir
                    </button>
                  )}
                </p>
              </div>
              <FacturaProvCell
                id={compra.id_compra}
                value={compra.numero_factura}
                editable={puedeEditarFactura}
                onSaved={async (id, nuevoValor) => {
                  const { data } = await comprasService.actualizarFactura(id, nuevoValor);
                  setData(prev => ({ ...prev, compra: data.compra }));
                }}
              />
              <FacturaImagenUpload
                id={compra.id_compra}
                url={buildFileUrl(compra.factura_imagen_url)}
                editable={puedeEditarFactura}
                onSubir={async (id, file) => {
                  const { data } = await comprasService.subirFacturaImagen(id, file);
                  setData(prev => ({ ...prev, compra: { ...prev.compra, factura_imagen_url: data.factura_imagen_url } }));
                }}
                onEliminar={async (id) => {
                  await comprasService.eliminarFacturaImagen(id);
                  setData(prev => ({ ...prev, compra: { ...prev.compra, factura_imagen_url: null } }));
                }}
              />
            </div>
            {compra.observaciones && (
              <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mb-1">Observaciones</p>
                <p className="text-sm text-zinc-700 dark:text-zinc-300">{compra.observaciones}</p>
              </div>
            )}
          </div>

          {/* Totales */}
          <div className="lg:w-64 p-5 bg-zinc-50/60 dark:bg-zinc-800/30 border-t border-zinc-100 dark:border-zinc-800 lg:border-t-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 mb-3">
              Totales
            </p>
            <div className="space-y-1.5 text-sm">
              {[
                ['Subtotal',  fmtMonto(compra.subtotal),     false],
                ['Descuento', `-${fmtMonto(compra.descuento)}`, false],
                ['Impuesto',  fmtMonto(compra.impuesto),     false],
                ['Flete',     fmtMonto(compra.flete),        false],
                ['Otros',     fmtMonto(compra.otros_costos), false],
              ].map(([l, v]) => (
                <div key={l} className="flex justify-between gap-4">
                  <span className="text-zinc-500 dark:text-zinc-400">{l}</span>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">{v}</span>
                </div>
              ))}

              <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2 mt-2 flex justify-between gap-4">
                <span className="font-bold text-zinc-900 dark:text-white">Total</span>
                <span className="font-bold font-mono text-zinc-900 dark:text-white text-base">{fmtMonto(compra.total)}</span>
              </div>

              <div className="flex justify-between gap-4 pt-1">
                <span className="text-zinc-500 dark:text-zinc-400">Saldo pendiente</span>
                <span className={`font-mono font-semibold ${
                  Number(compra.saldo_pendiente) > 0
                    ? 'text-orange-500 dark:text-orange-400'
                    : 'text-green-600 dark:text-green-400'
                }`}>
                  {fmtMonto(compra.saldo_pendiente)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div className="flex border-b border-zinc-200 dark:border-zinc-800 overflow-x-auto">
          {[
            { key: 'productos',   label: `Productos (${detalle.length})` },
            { key: 'recepciones', label: `Recepciones (${recepciones.length})` },
            { key: 'cuotas',      label: `Cuotas (${cuotas.length})` },
            { key: 'pagos',       label: `Pagos (${pagos.length})` },
          ].map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`px-5 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                tab === t.key
                  ? 'border-amber-400 text-zinc-900 dark:text-white'
                  : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300'
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab: Productos */}
        {tab === 'productos' && (
          <>
            {/* Desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 dark:border-zinc-800">
                    {['Producto', 'Foto', 'Cant. pedida', 'Cant. recibida', 'Pendiente', 'Llega',
                      ...(puedeVerCostos ? ['Precio unit.', 'Subtotal'] : [])
                    ].map(h => (
                      <th key={h} className={`${thCls} ${h === 'Foto' ? 'text-center w-20' : ''}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-50 dark:divide-zinc-800/60">
                  {detalle.map(d => {
                    const pendiente = +(Number(d.cantidad) - Number(d.cantidad_recibida)).toFixed(4);
                    return (
                      <tr key={d.id_detalle} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors">
                        <td className="px-4 py-3 align-middle">
                          <p className="font-medium text-zinc-900 dark:text-white">{d.producto}</p>
                          <p className="text-[11px] font-mono text-zinc-400 mt-0.5">{d.codigo_interno}</p>
                          {d.producto_detalle && (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{d.producto_detalle}</p>
                          )}
                          {specLinea(d) && (
                            <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-0.5">{specLinea(d)}</p>
                          )}
                          {d.observacion && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">📝 {d.observacion}</p>
                          )}
                          <SeriesDetalle
                            series={d.series ?? []}
                            maxCantidad={Number(d.cantidad)}
                            editable={puedeEditarFactura}
                            onAgregar={(numeroSerie, file) => agregarSerie(d.id_detalle, numeroSerie, file)}
                            onEditar={(idSerie, numeroSerie, file) => editarSerie(d.id_detalle, idSerie, numeroSerie, file)}
                            onEliminar={idSerie => eliminarSerie(d.id_detalle, idSerie)}
                          />
                        </td>
                        <td className="px-2 py-3 align-middle">
                          <ImagenDetalleUpload
                            compact
                            id={compra.id_compra}
                            idDetalle={d.id_detalle}
                            url={buildFileUrl(d.imagen_url)}
                            editable={puedeEditarFactura}
                            onSubir={subirImagenDetalle}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-zinc-700 dark:text-zinc-300">
                          {fmtNum(d.cantidad)} <span className="text-xs text-zinc-400">{d.unidad_codigo}</span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-green-600 dark:text-green-400">{fmtNum(d.cantidad_recibida)}</td>
                        <td className="px-4 py-3 text-right font-mono">
                          <span className={pendiente > 0 ? 'text-orange-500 dark:text-orange-400 font-semibold' : 'text-zinc-300 dark:text-zinc-600'}>
                            {fmtNum(pendiente)}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <FechaLlegadaCell
                            idCompra={compra.id_compra}
                            idDetalle={d.id_detalle}
                            valor={d.fecha_estim_llegada}
                            pendiente={pendiente}
                            editable={puedeEditarFechaLlegada}
                            onGuardado={fechaLlegadaGuardada}
                          />
                        </td>
                        {puedeVerCostos && (
                          <>
                            <td className="px-4 py-3 text-right font-mono text-zinc-600 dark:text-zinc-400">{fmtMonto(d.precio_unitario)}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-zinc-900 dark:text-white">{fmtMonto(d.subtotal)}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile — cards */}
            <div className="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
              {detalle.map(d => {
                const pendiente = +(Number(d.cantidad) - Number(d.cantidad_recibida)).toFixed(4);
                return (
                  <div key={d.id_detalle} className="px-4 py-4">
                    <div className="mb-3">
                      <p className="font-medium text-zinc-900 dark:text-white text-sm">{d.producto}</p>
                      <p className="text-[11px] font-mono text-zinc-400 mt-0.5">{d.codigo_interno}</p>
                      {d.producto_detalle && (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{d.producto_detalle}</p>
                      )}
                      {specLinea(d) && (
                        <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-0.5">{specLinea(d)}</p>
                      )}
                      {d.observacion && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">📝 {d.observacion}</p>
                      )}
                      <SeriesDetalle
                        series={d.series ?? []}
                        maxCantidad={Number(d.cantidad)}
                        editable={puedeEditarFactura}
                        onAgregar={(numeroSerie, file) => agregarSerie(d.id_detalle, numeroSerie, file)}
                        onEditar={(idSerie, numeroSerie, file) => editarSerie(d.id_detalle, idSerie, numeroSerie, file)}
                        onEliminar={idSerie => eliminarSerie(d.id_detalle, idSerie)}
                      />
                    </div>
                    <div className="mb-3">
                      <ImagenDetalleUpload
                        id={compra.id_compra}
                        idDetalle={d.id_detalle}
                        url={buildFileUrl(d.imagen_url)}
                        editable={puedeEditarFactura}
                        onSubir={subirImagenDetalle}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="text-zinc-400 mb-0.5">Pedido</p>
                        <p className="font-mono font-semibold text-zinc-700 dark:text-zinc-300">{fmtNum(d.cantidad)} {d.unidad_codigo}</p>
                      </div>
                      <div>
                        <p className="text-zinc-400 mb-0.5">Recibido</p>
                        <p className="font-mono font-semibold text-green-600 dark:text-green-400">{fmtNum(d.cantidad_recibida)}</p>
                      </div>
                      <div>
                        <p className="text-zinc-400 mb-0.5">Pendiente</p>
                        <p className={`font-mono font-semibold ${pendiente > 0 ? 'text-orange-500 dark:text-orange-400' : 'text-zinc-300 dark:text-zinc-600'}`}>
                          {fmtNum(pendiente)}
                        </p>
                      </div>
                      <div>
                        <p className="text-zinc-400 mb-0.5">Llega</p>
                        <FechaLlegadaCell
                          compact
                          idCompra={compra.id_compra}
                          idDetalle={d.id_detalle}
                          valor={d.fecha_estim_llegada}
                          pendiente={pendiente}
                          editable={puedeEditarFechaLlegada}
                          onGuardado={fechaLlegadaGuardada}
                        />
                      </div>
                      {puedeVerCostos && (
                        <div>
                          <p className="text-zinc-400 mb-0.5">Precio unit.</p>
                          <p className="font-mono text-zinc-600 dark:text-zinc-400">{fmtMonto(d.precio_unitario)}</p>
                        </div>
                      )}
                    </div>
                    {puedeVerCostos && (
                      <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex justify-end">
                        <span className="text-sm font-mono font-bold text-zinc-900 dark:text-white">{fmtMonto(d.subtotal)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Tab: Recepciones */}
        {tab === 'recepciones' && (
          recepciones.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-zinc-400 gap-2">
              <span className="text-3xl">📦</span>
              <p className="text-sm">Sin recepciones registradas todavía</p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {recepciones.map(r => (
                <div key={r.id_recepcion} className="px-4 py-4">
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white">{fmtDT(r.fecha)}</p>
                    <p className="text-xs text-zinc-400">{r.usuario_nombres} {r.usuario_apellidos}</p>
                  </div>
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium mb-2">
                    📍 {r.sucursal_nombre} — {r.deposito_nombre}
                  </p>
                  {r.items?.length > 0 && (
                    <ul className="text-xs text-zinc-600 dark:text-zinc-400 space-y-0.5 mb-2">
                      {r.items.map((it, i) => (
                        <li key={i}>
                          <span className="font-mono text-zinc-400 mr-1">{fmtNum(it.cantidad_recibida)}×</span>
                          {it.producto} <span className="font-mono text-[10px] text-zinc-400">({it.codigo_interno})</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {r.observaciones && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 italic bg-zinc-50 dark:bg-zinc-800/60 rounded-lg px-3 py-2">
                      {r.observaciones}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )
        )}

        {/* Tab: Cuotas */}
        {tab === 'cuotas' && (
          cuotas.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-zinc-400 gap-2">
              <span className="text-3xl">💳</span>
              <p className="text-sm">Sin cuotas (pago contado o compra no confirmada)</p>
            </div>
          ) : (
            <>
              {/* Desktop */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 dark:border-zinc-800">
                      {['Cuota', 'Vencimiento', 'Monto', 'Pagado', 'Saldo', 'Estado',
                        ...(puedeGestionCuotas ? [''] : [])
                      ].map(h => (
                        <th key={h} className={thCls}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-50 dark:divide-zinc-800/60">
                    {cuotas.map(c => (
                      <tr key={c.id_cuota} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors">
                        <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-white">#{c.numero_cuota}</td>
                        <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-400">{fmtFecha(c.fecha_vencimiento)}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-zinc-900 dark:text-white">{fmtMonto(c.monto)}</td>
                        <td className="px-4 py-3 text-right font-mono text-green-600 dark:text-green-400">{fmtMonto(c.monto_pagado)}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-orange-500 dark:text-orange-400">
                          {fmtMonto(Math.max(0, Number(c.monto) - Number(c.monto_pagado)))}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${CUOTA_BADGE[c.estado] ?? ''}`}>
                            {c.estado}
                          </span>
                        </td>
                        {puedeGestionCuotas && (
                          <td className="px-4 py-3">
                            {c.estado !== 'PAGADA' && (
                              <button onClick={() => { setModalErr(''); setCuotaEditar(c); }}
                                className="text-xs text-amber-500 hover:text-amber-700 transition-colors">
                                Editar
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile */}
              <div className="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
                {cuotas.map(c => (
                  <div key={c.id_cuota} className="px-4 py-4 flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-bold text-zinc-900 dark:text-white text-sm">Cuota #{c.numero_cuota}</span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${CUOTA_BADGE[c.estado] ?? ''}`}>
                          {c.estado}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mb-2">Vence: {fmtFecha(c.fecha_vencimiento)}</p>
                      <div className="flex gap-4 text-xs">
                        <div>
                          <p className="text-zinc-400">Monto</p>
                          <p className="font-mono font-semibold text-zinc-900 dark:text-white">{fmtMonto(c.monto)}</p>
                        </div>
                        <div>
                          <p className="text-zinc-400">Pagado</p>
                          <p className="font-mono text-green-600 dark:text-green-400">{fmtMonto(c.monto_pagado)}</p>
                        </div>
                        <div>
                          <p className="text-zinc-400">Saldo</p>
                          <p className="font-mono font-semibold text-orange-500 dark:text-orange-400">
                            {fmtMonto(Math.max(0, Number(c.monto) - Number(c.monto_pagado)))}
                          </p>
                        </div>
                      </div>
                    </div>
                    {puedeGestionCuotas && c.estado !== 'PAGADA' && (
                      <button onClick={() => { setModalErr(''); setCuotaEditar(c); }}
                        className="text-xs text-amber-500 hover:text-amber-700 transition-colors mt-1">
                        Editar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )
        )}

        {/* Tab: Pagos */}
        {tab === 'pagos' && (
          pagos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-zinc-400 gap-2">
              <span className="text-3xl">💰</span>
              <p className="text-sm">Sin pagos registrados</p>
            </div>
          ) : (
            <>
              {/* Desktop */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 dark:border-zinc-800">
                      {['Número', 'Fecha', 'Método', 'Monto', 'Cuota', 'Comprobante', 'Registrado por', ...(puedeAnulPago ? [''] : [])].map(h => (
                        <th key={h} className={thCls}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-50 dark:divide-zinc-800/60">
                    {pagos.map(p => (
                      <tr key={p.id_pago} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors">
                        <td className="px-4 py-3 font-mono text-xs text-zinc-500 dark:text-zinc-400">{p.numero}</td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">{fmtDT(p.fecha)}</td>
                        <td className="px-4 py-3 whitespace-nowrap text-zinc-700 dark:text-zinc-300">{p.metodo_pago}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-green-600 dark:text-green-400">{fmtMonto(p.monto)}</td>
                        <td className="px-4 py-3 text-zinc-400">{p.numero_cuota ? `#${p.numero_cuota}` : '—'}</td>
                        <td className="px-4 py-3">
                          {p.comprobante_url ? (
                            <ImagenAmpliable url={buildFileUrl(p.comprobante_url)} alt="Comprobante" className="w-9 h-9 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
                          ) : (
                            <span className="text-zinc-300 dark:text-zinc-600">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                          {p.usuario_nombres} {p.usuario_apellidos}
                        </td>
                        {puedeAnulPago && (
                          <td className="px-4 py-3">
                            <button
                              onClick={() => {
                                if (window.confirm(`¿Anular pago ${p.numero}?`)) {
                                  runAction(() => comprasService.anularPago(id, p.id_pago));
                                }
                              }}
                              className="text-xs text-red-500 hover:text-red-700 transition-colors">
                              Anular
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile */}
              <div className="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
                {pagos.map(p => (
                  <div key={p.id_pago} className="px-4 py-4">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div>
                        <span className="font-mono text-xs text-zinc-400">{p.numero}</span>
                        <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">{p.metodo_pago}</p>
                      </div>
                      <p className="font-mono font-bold text-green-600 dark:text-green-400">{fmtMonto(p.monto)}</p>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400 mb-2">
                      <span>{fmtDT(p.fecha)}</span>
                      {p.numero_cuota && <span>· Cuota #{p.numero_cuota}</span>}
                      <span>· {p.usuario_nombres} {p.usuario_apellidos}</span>
                    </div>
                    {p.comprobante_url && (
                      <div className="mb-2">
                        <ImagenAmpliable url={buildFileUrl(p.comprobante_url)} alt="Comprobante" className="w-10 h-10 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700" />
                      </div>
                    )}
                    {puedeAnulPago && (
                      <button
                        onClick={() => {
                          if (window.confirm(`¿Anular pago ${p.numero}?`)) {
                            runAction(() => comprasService.anularPago(id, p.id_pago));
                          }
                        }}
                        className="text-xs text-red-500 hover:text-red-700 transition-colors">
                        Anular pago
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}
