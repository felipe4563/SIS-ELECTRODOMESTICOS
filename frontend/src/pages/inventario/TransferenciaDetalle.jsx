import { useState, useEffect, Fragment } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { transferenciasService } from '../../services/transferencias.service';
import { productosService }       from '../../services/productos.service';
import { usePermission }          from '../../hooks/usePermission';
import { useEmpresa }             from '../../contexts/EmpresaContext';
import { descargarTransferenciaPDF } from './TransferenciaImprimir';
import { ubicacionesPosibles, permiteElegirExistente } from '../../utils/seriesUbicacion';

const fmtFecha = s => s ? new Date(s).toLocaleString('es-BO') : '—';
const fmtCant  = n => Math.round(Number(n ?? 0)).toLocaleString('es-BO');

// Fecha de hoy en hora local (no UTC): sirve de tope para el campo de fecha.
const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Normaliza a "YYYY-MM-DD". Las columnas DATE llegan como Date y se serializan
// en UTC; pasarlas por new Date() en Bolivia (UTC-4) restaría un día. Cuando
// ya viene como "YYYY-MM-DD" (respuesta del guardado) se devuelve tal cual.
const aISODate = s => {
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtFechaISO = iso => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}/${y}`;
};
const specLinea = d => [d.marca && `Marca: ${d.marca}`, d.modelo && `Mod: ${d.modelo}`, d.color && `Color: ${d.color}`, d.capacidad && `Cap: ${d.capacidad}`].filter(Boolean).join('  ·  ');

const ESTADO_BADGE = {
  BORRADOR:    { label: 'Borrador',    cls: 'bg-zinc-100   text-zinc-600   dark:bg-zinc-800      dark:text-zinc-400' },
  SOLICITADA:  { label: 'Solicitada',  cls: 'bg-blue-100   text-blue-700   dark:bg-blue-900/30   dark:text-blue-400' },
  EN_TRANSITO: { label: 'En tránsito', cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400' },
  RECIBIDA:    { label: 'Recibida',    cls: 'bg-green-100  text-green-700  dark:bg-green-900/30  dark:text-green-400' },
  PARCIAL:     { label: 'Parcial',     cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' },
  ANULADA:     { label: 'Anulada',     cls: 'bg-red-100    text-red-700    dark:bg-red-900/30    dark:text-red-400' },
};

// ── Fecha estimada de llegada de lo pendiente (por línea) ────────────────────
// Se edita con un clic sobre la fecha, sin abrir ningún modal. Solo tiene
// sentido mientras quede algo por llegar; en las líneas completas muestra "—".
function FechaLlegadaCell({ idTransferencia, idDetalle, valor, pendiente, editable, onGuardado, compact = false }) {
  const iso = aISODate(valor);
  const [editando, setEditando] = useState(false);
  const [draft, setDraft]       = useState(iso);
  const [guardando, setGuardando] = useState(false);
  const [error, setError]       = useState('');

  if (pendiente <= 0) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;

  const guardar = async () => {
    setGuardando(true); setError('');
    try {
      const { data } = await transferenciasService.actualizarFechaLlegadaDetalle(
        idTransferencia, idDetalle, draft || null
      );
      onGuardado(idDetalle, data.fecha_estim_llegada);
      setEditando(false);
    } catch (e) {
      setError(e.response?.data?.mensaje || 'No se pudo guardar');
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
            className="px-1.5 py-0.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-yellow-400" />
          <button onClick={guardar} disabled={guardando} title="Guardar"
            className="text-green-600 hover:text-green-700 disabled:opacity-40 text-sm leading-none px-1">✓</button>
          <button onClick={() => { setEditando(false); setDraft(iso); setError(''); }} disabled={guardando}
            title="Cancelar"
            className="text-zinc-400 hover:text-zinc-600 disabled:opacity-40 text-sm leading-none px-1">✕</button>
        </div>
        {error && <span className="text-[10px] text-red-500">{error}</span>}
      </div>
    );
  }

  const vencida = iso && iso < hoyLocal();
  const color   = vencida ? 'text-red-600 dark:text-red-400 font-medium'
                          : 'text-zinc-700 dark:text-zinc-300';
  const texto   = iso ? fmtFechaISO(iso) : (editable ? '+ Fecha' : 'Sin fecha');

  if (!editable) return <span className={`${color} ${compact ? 'text-xs' : ''}`}>{texto}</span>;

  return (
    <button onClick={() => { setDraft(iso); setEditando(true); }}
      title="Cambiar la fecha estimada de llegada"
      className={`${color} ${compact ? 'text-xs' : ''} ${iso ? '' : 'text-zinc-400 dark:text-zinc-500'} hover:underline decoration-dotted underline-offset-2`}>
      {texto}{vencida && ' ⚠'}
    </button>
  );
}

function Modal({ titulo, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{titulo}</h3>
          <button onClick={onClose} className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 text-xl leading-none">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export default function TransferenciaDetalle() {
  const { id }    = useParams();
  const navigate  = useNavigate();
  const { puede } = usePermission();
  const { empresa, logoUrl } = useEmpresa();

  const [trf,      setTrf]      = useState(null);
  const [cargando, setCargando] = useState(true);
  const [modal,    setModal]    = useState(null); // 'enviar' | 'recibir' | 'anular'
  const [obs,      setObs]      = useState('');
  const [sendItems, setSendItems] = useState([]);
  const [recvItems, setRecvItems] = useState([]);
  // La recepción suele cargarse uno o dos días después de que la mercadería
  // llegó, así que la fecha es editable en vez de ser siempre la de hoy.
  const [fechaRecepcion, setFechaRecepcion] = useState(hoyLocal());
  const [fechaEnvio, setFechaEnvio]         = useState(hoyLocal());
  const [procesando, setProcesando] = useState(false);
  const [error,    setError]    = useState('');
  const [descargando, setDescargando] = useState(false);
  const [motivoAnular, setMotivoAnular] = useState('');
  const [modalSeries, setModalSeries] = useState(null); // { id_detalle, id_producto, producto_nombre, cantidad, seleccion, disponibles, cargando, error, guardando }

  const cargar = async () => {
    setCargando(true);
    try {
      const res = await transferenciasService.getOne(id);
      setTrf(res.data);
    } catch { navigate('/inventario/transferencias'); }
    finally { setCargando(false); }
  };

  useEffect(() => { cargar(); }, [id]); // eslint-disable-line

  const abrirEnviar = () => {
    const pendientes = (trf?.detalle ?? []).filter(
      d => Number(d.cantidad_despachada) < Number(d.cantidad_enviada)
    );
    setSendItems(pendientes.map(d => {
      const aEnviar = Math.round(Number(d.cantidad_enviada) - Number(d.cantidad_despachada));
      const series = (d.series ?? []).filter(s => s.estado === 'EN_STOCK' && String(s.id_deposito_actual) === String(d.id_deposito_origen));
      return {
        id_detalle: d.id_detalle,
        producto_nombre: d.producto_nombre,
        marca: d.marca, modelo: d.modelo, color: d.color, capacidad: d.capacidad,
        deposito_origen_nombre: d.deposito_origen_nombre,
        cantidad_enviada: d.cantidad_enviada,
        cantidad_despachada: d.cantidad_despachada,
        cantidad_a_enviar: aEnviar,
        series,
        seleccion: series.slice(0, aEnviar).map(s => s.id_serie),
      };
    }));
    setFechaEnvio(hoyLocal());
    setModal('enviar');
  };

  const abrirRecibir = () => {
    const pendientes = (trf?.detalle ?? []).filter(
      d => Number(d.cantidad_recibida) < Number(d.cantidad_despachada)
    );
    setRecvItems(pendientes.map(d => {
      const aRecibir = Math.round(Number(d.cantidad_despachada) - Number(d.cantidad_recibida));
      const series = (d.series ?? []).filter(s => s.estado === 'EN_TRANSITO');
      return {
        id_detalle: d.id_detalle,
        producto_nombre: d.producto_nombre,
        marca: d.marca, modelo: d.modelo, color: d.color, capacidad: d.capacidad,
        deposito_origen_nombre: d.deposito_origen_nombre,
        cantidad_despachada: d.cantidad_despachada,
        cantidad_recibida: d.cantidad_recibida,
        cantidad_a_recibir: aRecibir,
        series,
        seleccion: series.slice(0, aRecibir).map(s => s.id_serie),
      };
    }));
    setFechaRecepcion(hoyLocal());
    setModal('recibir');
  };

  const accion = async () => {
    setError('');
    setProcesando(true);
    try {
      if (modal === 'enviar') {
        const items = sendItems.map(it => ({ id_detalle: it.id_detalle, cantidad_a_enviar: it.cantidad_a_enviar, series: it.seleccion }));
        await transferenciasService.enviar(id, { items, observaciones: obs, fecha: fechaEnvio });
      } else if (modal === 'recibir') {
        const items = recvItems.map(it => ({ id_detalle: it.id_detalle, cantidad_a_recibir: it.cantidad_a_recibir, series: it.seleccion }));
        await transferenciasService.recibir(id, { items, observaciones: obs, fecha: fechaRecepcion });
      } else if (modal === 'anular') {
        await transferenciasService.anular(id, { motivo: motivoAnular });
      }
      setModal(null);
      setObs('');
      setMotivoAnular('');
      await cargar();
    } catch (err) {
      setError(err.response?.data?.mensaje ?? 'Error al procesar');
    } finally {
      setProcesando(false);
    }
  };

  const abrirSeries = async (d) => {
    // En BORRADOR el modal sigue siendo lo que era: se arma un conjunto y se
    // guarda entero (por eso desmarcar quita la serie). Una vez emitida, las
    // unidades ya se movieron y las series se agregan de a una, con la
    // ubicación que corresponde a dónde está cada unidad.
    const emitida   = trf.estado !== 'BORRADOR';
    const ubicDisp  = emitida ? ubicacionesPosibles(trf.estado, d) : ['ORIGEN'];
    const ubicacion = ubicDisp[0] ?? null;

    setModalSeries({
      id_detalle: d.id_detalle,
      id_producto: d.id_producto,
      producto_nombre: d.producto_nombre,
      cantidad: d.cantidad_enviada,
      seleccion: (d.series ?? []).map(s => s.id_serie),
      yaCargadas: (d.series ?? []),
      emitida,
      ubicDisp,
      ubicacion,
      numeroNuevo: '',
      disponibles: [],
      cargando: true,
      error: '',
      guardando: false,
    });
    if (emitida && !permiteElegirExistente(ubicacion)) {
      // En tránsito no hay series libres que listar: sólo se escribe.
      setModalSeries(prev => (prev && prev.id_detalle === d.id_detalle) ? { ...prev, cargando: false } : prev);
      return;
    }
    try {
      const deposito = ubicacion === 'DESTINO' ? trf.id_deposito_destino : d.id_deposito_origen;
      const { data } = await productosService.getSeriesProducto(d.id_producto, deposito, {
        excluirTransferencia: trf.id_transferencia,
        // Ya emitida se listan las series del depósito de DESTINO, donde viven
        // las unidades que llegaron por otras transferencias ya recibidas:
        // engancharlas se las borraría del detalle de aquel documento.
        sinEnganche: emitida,
      });
      setModalSeries(prev => (prev && prev.id_detalle === d.id_detalle) ? { ...prev, disponibles: data.series ?? [], cargando: false } : prev);
    } catch {
      setModalSeries(prev => (prev && prev.id_detalle === d.id_detalle) ? { ...prev, error: 'Error al cargar las series', cargando: false } : prev);
    }
  };

  const toggleSerieModal = (id_serie) => {
    setModalSeries(prev => {
      if (!prev) return prev;
      const marcada = prev.seleccion.includes(id_serie);
      if (marcada) return { ...prev, seleccion: prev.seleccion.filter(s => s !== id_serie) };
      if (prev.seleccion.length >= Number(prev.cantidad)) return prev;
      return { ...prev, seleccion: [...prev.seleccion, id_serie] };
    });
  };

  // Agrega UNA serie a la línea, escrita o elegida.
  //
  // En una transferencia emitida es el único camino: el PUT general que usa
  // guardarSeriesModal el backend sólo lo acepta en BORRADOR. En borrador se
  // usa sólo para escribir un número nuevo — el marcar y desmarcar sigue yendo
  // por el PUT —, y por eso ahí el modal no se cierra: la serie recién creada
  // se suma a la lista y queda marcada, para que el Guardar de siempre la
  // conserve en vez de soltarla.
  const agregarSerie = async (payload) => {
    if (!modalSeries) return;
    setModalSeries(prev => prev ? { ...prev, guardando: true, error: '' } : prev);
    try {
      const { data } = await transferenciasService.agregarSerieDetalle(id, modalSeries.id_detalle, {
        ...payload,
        ubicacion: modalSeries.ubicacion,
      });
      if (modalSeries.emitida) {
        setModalSeries(null);
        await cargar();
        return;
      }
      const nueva = { id_serie: data.id_serie, numero_serie: data.numero_serie, escrita_a_mano: true };
      setModalSeries(prev => prev ? {
        ...prev,
        guardando: false,
        numeroNuevo: '',
        disponibles: prev.disponibles.some(s => s.id_serie === nueva.id_serie) ? prev.disponibles : [...prev.disponibles, nueva],
        seleccion:   prev.seleccion.includes(nueva.id_serie)                   ? prev.seleccion   : [...prev.seleccion, nueva.id_serie],
        yaCargadas:  prev.yaCargadas.some(s => s.id_serie === nueva.id_serie)  ? prev.yaCargadas  : [...prev.yaCargadas, nueva],
      } : prev);
      // El modal queda abierto, pero los chips de series de la pantalla de
      // atrás salen de trf: sin esto muestran lo de antes.
      await cargar();
    } catch (err) {
      setModalSeries(prev => prev ? {
        ...prev,
        guardando: false,
        error: err.response?.data?.mensaje ?? 'Error al agregar el número de serie',
      } : prev);
    }
  };

  // Quita una serie ya cargada. Es el reverso de agregarSerie: con el número
  // escrito a mano, equivocarse es lo más probable, y sin esto el número mal
  // tipeado queda ocupando cupo y bloqueando el correcto.
  const quitarSerie = async (idSerie) => {
    if (!modalSeries) return;
    setModalSeries(prev => prev ? { ...prev, guardando: true, error: '' } : prev);
    try {
      await transferenciasService.quitarSerieDetalle(id, modalSeries.id_detalle, idSerie);
      if (modalSeries.emitida) {
        setModalSeries(null);
        await cargar();
        return;
      }
      // En borrador el modal queda abierto, igual que al agregar.
      setModalSeries(prev => prev ? {
        ...prev,
        guardando: false,
        seleccion:   prev.seleccion.filter(x => x !== idSerie),
        yaCargadas:  prev.yaCargadas.filter(s => s.id_serie !== idSerie),
        disponibles: prev.disponibles.filter(s => s.id_serie !== idSerie),
      } : prev);
      await cargar();
    } catch (err) {
      setModalSeries(prev => prev ? {
        ...prev,
        guardando: false,
        error: err.response?.data?.mensaje ?? 'Error al quitar el número de serie',
      } : prev);
    }
  };

  // Qué series ofrece quitar el modal. En una transferencia emitida, todas las
  // cargadas: es el único camino para sacarlas. En borrador, sólo las escritas
  // a mano — las que vinieron de una compra se sacan desmarcándolas, y Quitar
  // ni siquiera las borraría, sólo las desengancharía (igual que desmarcar).
  const seriesQuitables = !modalSeries ? []
    : modalSeries.emitida ? modalSeries.yaCargadas
    : modalSeries.yaCargadas.filter(s => s.escrita_a_mano);

  // Sólo en borrador, donde la línea entera es una sola ubicación (el origen)
  // y el tope es la cantidad pedida. En una emitida el cupo es por ubicación y
  // no se puede deducir de este contador: ahí decide el servidor.
  // Cuenta el máximo entre lo marcado sin guardar y lo ya enganchado en la
  // base, que es contra lo que mide el servidor.
  const lineaLlena = !modalSeries || modalSeries.emitida ? false
    : Math.max(modalSeries.seleccion.length, modalSeries.yaCargadas.length) >= Number(modalSeries.cantidad);

  // Cambiar de ubicación cambia el depósito donde buscar las series elegibles.
  const cambiarUbicacion = async (ubicacion) => {
    setModalSeries(prev => ({ ...prev, ubicacion, disponibles: [], error: '', cargando: permiteElegirExistente(ubicacion) }));
    if (!permiteElegirExistente(ubicacion)) return;
    const linea = (trf.detalle ?? []).find(x => x.id_detalle === modalSeries.id_detalle);
    try {
      const deposito = ubicacion === 'DESTINO' ? trf.id_deposito_destino : linea?.id_deposito_origen;
      const { data } = await productosService.getSeriesProducto(modalSeries.id_producto, deposito, {
        excluirTransferencia: trf.id_transferencia,
        sinEnganche: modalSeries.emitida,
      });
      setModalSeries(prev => prev ? { ...prev, disponibles: data.series ?? [], cargando: false } : prev);
    } catch {
      setModalSeries(prev => prev ? { ...prev, error: 'Error al cargar las series', cargando: false } : prev);
    }
  };

  const guardarSeriesModal = async () => {
    if (!modalSeries) return;
    setModalSeries(prev => ({ ...prev, guardando: true, error: '' }));
    try {
      const items = (trf.detalle ?? []).map(d => ({
        id_producto: d.id_producto,
        id_deposito_origen: d.id_deposito_origen,
        cantidad: d.cantidad_enviada,
        observacion: d.observacion,
        series: d.id_detalle === modalSeries.id_detalle ? modalSeries.seleccion : (d.series ?? []).map(s => s.id_serie),
      }));
      await transferenciasService.update(id, {
        id_deposito_destino: trf.id_deposito_destino,
        observaciones: trf.observaciones,
        items,
      });
      setModalSeries(null);
      await cargar();
    } catch (err) {
      setModalSeries(prev => ({ ...prev, guardando: false, error: err.response?.data?.mensaje ?? 'Error al guardar las series' }));
    }
  };

  const emitir = async () => {
    setError('');
    setProcesando(true);
    try {
      await transferenciasService.emitir(id);
      await cargar();
    } catch (err) {
      setError(err.response?.data?.mensaje ?? 'Error al emitir la transferencia');
    } finally {
      setProcesando(false);
    }
  };

  if (cargando) return <div className="flex items-center justify-center py-32 text-zinc-400">Cargando…</div>;
  if (!trf)     return null;

  const badge = ESTADO_BADGE[trf.estado] ?? { label: trf.estado, cls: 'bg-zinc-100 text-zinc-600' };
  const puedeEditar  = puede('transferir_solicitar', 'inventario');
  const puedeEnviar  = puede('transferir_enviar', 'inventario');
  const puedeRecibir = puede('transferir_recibir', 'inventario');
  const puedeAnular  = puede('transferir_anular', 'inventario');

  // Las series las carga tanto quien despacha como quien recibe: de quién es la
  // unidad depende del estado. Sólo se cierra con la transferencia anulada.
  const puedeTocarSeries =
    (puedeEditar || puedeEnviar || puedeRecibir) && trf?.estado !== 'ANULADA';

  // La fecha de llegada la anota tanto quien despacha como quien recibe, y
  // solo mientras la transferencia siga abierta.
  const puedeEditarFechaLlegada =
    (puedeEditar || puedeEnviar || puedeRecibir) &&
    !['RECIBIDA', 'ANULADA'].includes(trf?.estado);

  // Resumen para el encabezado: la fecha más próxima de lo que falta llegar.
  // Si hay varias, se avisa cuántas más, porque una sola fecha no representa
  // a toda la transferencia cuando cada producto llega por su lado.
  const fechasPendientes = [...new Set(
    (trf?.detalle ?? [])
      .filter(d => Number(d.cantidad_enviada) - Number(d.cantidad_recibida) > 0 && d.fecha_estim_llegada)
      .map(d => aISODate(d.fecha_estim_llegada))
      .filter(Boolean)
  )].sort();
  const etiquetaProximaLlegada = fechasPendientes.length === 1
    ? fmtFechaISO(fechasPendientes[0])
    : `${fmtFechaISO(fechasPendientes[0])} (+${fechasPendientes.length - 1} fecha${fechasPendientes.length > 2 ? 's' : ''} más)`;

  // Refresca la celda en el estado local, sin recargar toda la transferencia.
  const fechaLlegadaGuardada = (idDetalle, fecha) => {
    setTrf(prev => prev && ({
      ...prev,
      detalle: (prev.detalle ?? []).map(d =>
        d.id_detalle === idDetalle ? { ...d, fecha_estim_llegada: fecha } : d),
    }));
  };

  const textaCls = 'w-full px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-yellow-400';

  const etiquetasDisponibles = (trf.detalle ?? []).filter(d => d.codigo_interno);
  const handleImprimirEtiquetas = () => {
    navigate(`/inventario/transferencias/${id}/etiquetas`, {
      state: {
        etiquetas: etiquetasDisponibles.map(d => ({
          nombre: d.producto_nombre,
          detalle: d.producto_detalle,
          codigo_interno: d.codigo_interno,
          marca: d.marca, modelo: d.modelo, color: d.color, capacidad: d.capacidad,
          series: d.series,
          copias: 1,
        })),
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <button onClick={() => navigate('/inventario/transferencias')} className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 mb-1">
            ← Transferencias
          </button>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-zinc-900 dark:text-white font-mono">{trf.numero}</h1>
            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => navigate(`/inventario/transferencias/${id}/imprimir`)}
            className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-semibold text-sm transition-colors"
          >
            Imprimir
          </button>
          <button
            onClick={async () => {
              setDescargando(true);
              try { await descargarTransferenciaPDF(id, empresa, logoUrl); }
              finally { setDescargando(false); }
            }}
            disabled={descargando}
            className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-60 font-semibold text-sm transition-colors"
          >
            {descargando ? 'Generando…' : 'Comprobante PDF'}
          </button>
          {etiquetasDisponibles.length > 0 && (
            <button
              onClick={handleImprimirEtiquetas}
              className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-semibold text-sm transition-colors"
            >
              Etiquetas
            </button>
          )}
          {trf.estado === 'BORRADOR' && puedeEditar && (
            <button onClick={() => navigate(`/inventario/transferencias/${id}/editar`)}
              className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-semibold text-sm transition-colors">
              Editar
            </button>
          )}
          {trf.estado === 'BORRADOR' && puedeEditar && (
            <button onClick={emitir} disabled={procesando}
              className="px-4 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-500 disabled:opacity-60 text-zinc-900 font-semibold text-sm transition-colors">
              {procesando ? 'Emitiendo…' : 'Emitir'}
            </button>
          )}
          {['SOLICITADA', 'EN_TRANSITO', 'PARCIAL'].includes(trf.estado) && puedeEnviar &&
            (trf.detalle ?? []).some(d => Number(d.cantidad_despachada) < Number(d.cantidad_enviada)) && (
            <button onClick={abrirEnviar}
              className="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white font-semibold text-sm transition-colors">
              Enviar mercadería
            </button>
          )}
          {['EN_TRANSITO', 'PARCIAL'].includes(trf.estado) && puedeRecibir && (
            <button onClick={abrirRecibir}
              className="px-4 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-500 text-zinc-900 font-semibold text-sm transition-colors">
              Recibir mercadería
            </button>
          )}
          {['SOLICITADA', 'EN_TRANSITO', 'PARCIAL'].includes(trf.estado) && puedeAnular && (
            <button onClick={() => setModal('anular')}
              className="px-4 py-2 rounded-xl border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 font-semibold text-sm transition-colors">
              Anular
            </button>
          )}
        </div>
      </div>

      {error && !modal && (
        <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {/* Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          { label: 'Depósito origen',  value: trf.deposito_origen_nombre ? `${trf.deposito_origen_nombre}${trf.deposito_origen_codigo ? ` (${trf.deposito_origen_codigo})` : ''}` : 'Varios depósitos' },
          { label: 'Depósito destino', value: `${trf.deposito_destino_nombre} (${trf.deposito_destino_codigo})` },
          { label: 'Solicitada',       value: fmtFecha(trf.fecha_solicitud) },
          { label: 'Enviada',          value: fmtFecha(trf.fecha_envio) },
          { label: 'Recibida',         value: fmtFecha(trf.fecha_recepcion) },
          ...(fechasPendientes.length ? [{ label: 'Est. llegada', value: etiquetaProximaLlegada }] : []),
          { label: 'Solicita',         value: trf.solicita_nombres ? `${trf.solicita_nombres} ${trf.solicita_apellidos}` : '—' },
        ].map(({ label, value }) => (
          <div key={label} className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 px-4 py-3">
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-0.5">{label}</p>
            <p className="text-sm font-medium text-zinc-900 dark:text-white">{value}</p>
          </div>
        ))}
      </div>

      {(trf.observaciones || trf.observaciones_envio || trf.observaciones_recepcion) && (
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 px-4 py-3 space-y-2.5">
          {trf.observaciones && (
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-0.5">Observaciones (solicitud)</p>
              <p className="text-sm text-zinc-700 dark:text-zinc-300">{trf.observaciones}</p>
            </div>
          )}
          {trf.observaciones_envio && (
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-0.5">Observaciones (envío)</p>
              <p className="text-sm text-zinc-700 dark:text-zinc-300">{trf.observaciones_envio}</p>
            </div>
          )}
          {trf.observaciones_recepcion && (
            <div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-0.5">Observaciones (recepción)</p>
              <p className="text-sm text-zinc-700 dark:text-zinc-300">{trf.observaciones_recepcion}</p>
            </div>
          )}
        </div>
      )}

      {trf.motivo_anulacion && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-red-500 dark:text-red-400 mb-0.5">Motivo de anulación</p>
          <p className="text-sm text-red-700 dark:text-red-300">{trf.motivo_anulacion}</p>
        </div>
      )}

      {/* Detalle */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800">
          <p className="text-sm font-semibold text-zinc-900 dark:text-white">Productos</p>
        </div>

        {/* ── Tarjetas — móvil < md ── */}
        <div className="md:hidden">
          {Object.entries(
            (trf.detalle ?? []).reduce((acc, d) => {
              const k = d.deposito_origen_nombre || '';
              (acc[k] ??= []).push(d);
              return acc;
            }, {})
          ).map(([nombreDeposito, filas], index) => (
            <div key={nombreDeposito || 'sin-origen'} className={index > 0 ? 'mt-1' : ''}>
              {nombreDeposito && (
                <p className="px-4 py-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide bg-zinc-50 dark:bg-zinc-800/60 border-y border-zinc-100 dark:border-zinc-800">
                  Origen: {nombreDeposito}
                </p>
              )}
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {filas.map(d => {
                  const pendiente = Number(d.cantidad_despachada) - Number(d.cantidad_recibida);
                  return (
                    <div key={d.id_detalle} className="px-4 py-3 space-y-2">
                      <div>
                        <p className="font-medium text-sm text-zinc-900 dark:text-white">{d.producto_nombre}</p>
                        <p className="text-[11px] font-mono text-zinc-400">{d.codigo_interno}</p>
                        {d.producto_detalle && (
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{d.producto_detalle}</p>
                        )}
                        {specLinea(d) && (
                          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{specLinea(d)}</p>
                        )}
                        {d.series?.length > 0 && (
                          <p className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            N° serie: {d.series.map(s => s.numero_serie).join(', ')}
                          </p>
                        )}
                      </div>
                      {d.unidad_nombre && (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Unidad: {d.unidad_nombre}</p>
                      )}
                      {puedeTocarSeries && (
                        <button type="button" onClick={() => abrirSeries(d)}
                          className="text-[11px] px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/30 transition-colors">
                          {d.series?.length > 0 ? `Series elegidas (${d.series.length}/${fmtCant(d.cantidad_enviada)})` : 'Elegir series'}
                        </button>
                      )}
                      <div className="flex items-center gap-4 text-xs flex-wrap">
                        <div>
                          <span className="text-zinc-400 dark:text-zinc-500">Solicitado </span>
                          <span className="font-mono font-semibold text-zinc-900 dark:text-white">{fmtCant(d.cantidad_enviada)}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 dark:text-zinc-500">Despachado </span>
                          <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">{fmtCant(d.cantidad_despachada)}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 dark:text-zinc-500">Recibido </span>
                          <span className="font-mono font-semibold text-green-600 dark:text-green-400">{fmtCant(d.cantidad_recibida)}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 dark:text-zinc-500">Pendiente </span>
                          <span className={`font-mono font-semibold ${pendiente > 0 ? 'text-orange-600 dark:text-orange-400' : 'text-zinc-400'}`}>
                            {fmtCant(pendiente)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-zinc-400 dark:text-zinc-500">Llega </span>
                          <FechaLlegadaCell
                            idTransferencia={trf.id_transferencia}
                            idDetalle={d.id_detalle}
                            valor={d.fecha_estim_llegada}
                            pendiente={Number(d.cantidad_enviada) - Number(d.cantidad_recibida)}
                            editable={puedeEditarFechaLlegada}
                            onGuardado={fechaLlegadaGuardada}
                            compact />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* ── Tabla — desktop md+ ── */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-zinc-50 dark:bg-zinc-800/60 border-b border-zinc-200 dark:border-zinc-800">
                {['Producto', 'Unidad', 'Solicitado', 'Despachado', 'Recibido', 'Pendiente', 'Llega'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-zinc-500 dark:text-zinc-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {Object.entries(
                (trf.detalle ?? []).reduce((acc, d) => {
                  const k = d.deposito_origen_nombre || '';
                  (acc[k] ??= []).push(d);
                  return acc;
                }, {})
              ).map(([nombreDeposito, filas], index) => (
                <Fragment key={nombreDeposito || 'sin-origen'}>
                  {nombreDeposito && (
                    <tr className={index > 0 ? 'border-t-2 border-zinc-200 dark:border-zinc-700' : ''}>
                      <td colSpan={7} className="px-4 py-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide bg-zinc-50 dark:bg-zinc-800/60">
                        Origen: {nombreDeposito}
                      </td>
                    </tr>
                  )}
                  {filas.map(d => {
                    const pendiente  = Number(d.cantidad_despachada) - Number(d.cantidad_recibida);
                    // La fecha cubre todo lo que todavía no llegó a destino,
                    // ya esté en camino o sin despachar todavía.
                    const faltaLlegar = Number(d.cantidad_enviada) - Number(d.cantidad_recibida);
                    return (
                      <tr key={d.id_detalle}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-zinc-900 dark:text-white">{d.producto_nombre}</p>
                          <p className="text-[11px] font-mono text-zinc-400">{d.codigo_interno}</p>
                          {d.producto_detalle && (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{d.producto_detalle}</p>
                          )}
                          {specLinea(d) && (
                            <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{specLinea(d)}</p>
                          )}
                          {d.series?.length > 0 && (
                            <p className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                              N° serie: {d.series.map(s => s.numero_serie).join(', ')}
                            </p>
                          )}
                          {trf.estado === 'BORRADOR' && puedeEditar && (
                            <button type="button" onClick={() => abrirSeries(d)}
                              className="mt-1.5 text-[11px] px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/30 transition-colors">
                              {d.series?.length > 0 ? `Series elegidas (${d.series.length}/${fmtCant(d.cantidad_enviada)})` : 'Elegir series'}
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400">{d.unidad_nombre}</td>
                        <td className="px-4 py-3 font-mono text-zinc-900 dark:text-white">{fmtCant(d.cantidad_enviada)}</td>
                        <td className="px-4 py-3 font-mono text-blue-600 dark:text-blue-400">{fmtCant(d.cantidad_despachada)}</td>
                        <td className="px-4 py-3 font-mono text-green-600 dark:text-green-400">{fmtCant(d.cantidad_recibida)}</td>
                        <td className="px-4 py-3 font-mono">
                          <span className={pendiente > 0 ? 'text-orange-600 dark:text-orange-400 font-semibold' : 'text-zinc-400'}>
                            {fmtCant(pendiente)}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <FechaLlegadaCell
                            idTransferencia={trf.id_transferencia}
                            idDetalle={d.id_detalle}
                            valor={d.fecha_estim_llegada}
                            pendiente={faltaLlegar}
                            editable={puedeEditarFechaLlegada}
                            onGuardado={fechaLlegadaGuardada} />
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Enviar */}
      {modal === 'enviar' && (
        <Modal titulo="Confirmar envío" onClose={() => setModal(null)}>
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              El stock saldrá del depósito <strong>{trf.deposito_origen_nombre || 'varios depósitos'}</strong>. Si no envía todo, puede completar el resto después con un nuevo envío.
            </p>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {sendItems.map((item, i) => {
                const aEnviar = Math.round(Number(item.cantidad_a_enviar) || 0);
                const faltanSeries = item.series.length > 0 && item.seleccion.length < aEnviar;
                return (
                  <div key={item.id_detalle} className="bg-zinc-50 dark:bg-zinc-800 rounded-xl px-3 py-2 space-y-1.5">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-zinc-900 dark:text-white truncate">{item.producto_nombre}</p>
                        {specLinea(item) && (
                          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{specLinea(item)}</p>
                        )}
                        {item.deposito_origen_nombre && (
                          <span className="inline-block mt-0.5 mb-0.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-medium">
                            Origen: {item.deposito_origen_nombre}
                          </span>
                        )}
                        <p className="text-[11px] text-zinc-400">
                          Solicitado: {fmtCant(item.cantidad_enviada)} · Despachado: {fmtCant(item.cantidad_despachada)}
                        </p>
                      </div>
                      <div className="w-28">
                        <label className="text-[10px] text-zinc-500 dark:text-zinc-400">A enviar</label>
                        <input
                          type="number"
                          min={0}
                          max={Math.round(Number(item.cantidad_enviada) - Number(item.cantidad_despachada))}
                          step="1"
                          value={item.cantidad_a_enviar}
                          onChange={e => {
                            const val = e.target.value === '' ? '' : Math.round(Number(e.target.value));
                            setSendItems(prev => prev.map((it, idx) => {
                              if (idx !== i) return it;
                              const nuevaCant = val === '' ? 0 : val;
                              return { ...it, cantidad_a_enviar: val, seleccion: it.seleccion.slice(0, nuevaCant) };
                            }));
                          }}
                          className="w-full px-2 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-yellow-400 text-right"
                        />
                      </div>
                    </div>
                    {item.series.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Elegí qué serie(s) enviar ({item.seleccion.length}/{aEnviar}):
                        </p>
                        <div className="space-y-0.5 max-h-28 overflow-y-auto">
                          {item.series.map(s => {
                            const marcada   = item.seleccion.includes(s.id_serie);
                            const bloqueada = !marcada && item.seleccion.length >= aEnviar;
                            return (
                              <label key={s.id_serie}
                                className={`flex items-center gap-1.5 text-[11px] px-1 py-0.5 rounded cursor-pointer ${bloqueada ? 'opacity-40 cursor-not-allowed' : 'hover:bg-white dark:hover:bg-zinc-900'}`}>
                                <input type="checkbox" checked={marcada} disabled={bloqueada}
                                  onChange={() => setSendItems(prev => prev.map((it, idx) => {
                                    if (idx !== i) return it;
                                    if (marcada) return { ...it, seleccion: it.seleccion.filter(id => id !== s.id_serie) };
                                    if (it.seleccion.length >= aEnviar) return it;
                                    return { ...it, seleccion: [...it.seleccion, s.id_serie] };
                                  }))}
                                  className="rounded accent-blue-500" />
                                <span className="font-mono text-zinc-700 dark:text-zinc-300">{s.numero_serie}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {faltanSeries && (
                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        Elegí {aEnviar - item.seleccion.length} serie(s) más para esta línea antes de enviar.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-500 dark:text-zinc-400 mb-1">Fecha del envío</label>
              <input type="date" value={fechaEnvio}
                max={hoyLocal()} min={aISODate(trf.fecha_solicitud) || undefined}
                onChange={e => setFechaEnvio(e.target.value)}
                className={textaCls} />
              <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
                {aISODate(trf.fecha_solicitud) === hoyLocal()
                  ? 'La transferencia se solicitó hoy, así que hoy es la única fecha posible.'
                  : 'Cambiala si la mercadería salió un día anterior'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-500 dark:text-zinc-400 mb-1">Observaciones</label>
              <textarea rows={2} value={obs} onChange={e => setObs(e.target.value)}
                className={`${textaCls} resize-none`} placeholder="Opcional…" />
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={accion} disabled={procesando || !fechaEnvio || sendItems.some(it => it.series.length > 0 && it.seleccion.length < Math.round(Number(it.cantidad_a_enviar) || 0))}
                className="flex-1 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 disabled:opacity-60 text-white font-semibold text-sm transition-colors">
                {procesando ? 'Procesando…' : 'Confirmar envío'}
              </button>
              <button onClick={() => setModal(null)}
                className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Recibir */}
      {modal === 'recibir' && (
        <Modal titulo="Recibir mercadería" onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {recvItems.map((item, i) => {
                const aRecibir = Math.round(Number(item.cantidad_a_recibir) || 0);
                const faltanSeries = item.series.length > 0 && item.seleccion.length < aRecibir;
                return (
                  <div key={item.id_detalle} className="bg-zinc-50 dark:bg-zinc-800 rounded-xl px-3 py-2 space-y-1.5">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-zinc-900 dark:text-white truncate">{item.producto_nombre}</p>
                        {specLinea(item) && (
                          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{specLinea(item)}</p>
                        )}
                        {item.deposito_origen_nombre && (
                          <span className="inline-block mt-0.5 mb-0.5 text-[10px] px-1.5 py-0.5 rounded bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 font-medium">
                            Origen: {item.deposito_origen_nombre}
                          </span>
                        )}
                        <p className="text-[11px] text-zinc-400">
                          Despachado: {fmtCant(item.cantidad_despachada)} · Recibido: {fmtCant(item.cantidad_recibida)}
                        </p>
                      </div>
                      <div className="w-28">
                        <label className="text-[10px] text-zinc-500 dark:text-zinc-400">A recibir</label>
                        <input
                          type="number"
                          min={0}
                          max={Math.round(Number(item.cantidad_despachada) - Number(item.cantidad_recibida))}
                          step="1"
                          value={item.cantidad_a_recibir}
                          onChange={e => {
                            const val = e.target.value === '' ? '' : Math.round(Number(e.target.value));
                            setRecvItems(prev => prev.map((it, idx) => {
                              if (idx !== i) return it;
                              const nuevaCant = val === '' ? 0 : val;
                              return { ...it, cantidad_a_recibir: val, seleccion: it.seleccion.slice(0, nuevaCant) };
                            }));
                          }}
                          className="w-full px-2 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-yellow-400 text-right"
                        />
                      </div>
                    </div>
                    {item.series.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Elegí qué serie(s) recibir ({item.seleccion.length}/{aRecibir}):
                        </p>
                        <div className="space-y-0.5 max-h-28 overflow-y-auto">
                          {item.series.map(s => {
                            const marcada   = item.seleccion.includes(s.id_serie);
                            const bloqueada = !marcada && item.seleccion.length >= aRecibir;
                            return (
                              <label key={s.id_serie}
                                className={`flex items-center gap-1.5 text-[11px] px-1 py-0.5 rounded cursor-pointer ${bloqueada ? 'opacity-40 cursor-not-allowed' : 'hover:bg-white dark:hover:bg-zinc-900'}`}>
                                <input type="checkbox" checked={marcada} disabled={bloqueada}
                                  onChange={() => setRecvItems(prev => prev.map((it, idx) => {
                                    if (idx !== i) return it;
                                    if (marcada) return { ...it, seleccion: it.seleccion.filter(id => id !== s.id_serie) };
                                    if (it.seleccion.length >= aRecibir) return it;
                                    return { ...it, seleccion: [...it.seleccion, s.id_serie] };
                                  }))}
                                  className="rounded accent-yellow-500" />
                                <span className="font-mono text-zinc-700 dark:text-zinc-300">{s.numero_serie}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {faltanSeries && (
                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        Elegí {aRecibir - item.seleccion.length} serie(s) más para esta línea antes de recibir.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-500 dark:text-zinc-400 mb-1">Fecha de la recepción</label>
              <input type="date" value={fechaRecepcion}
                max={hoyLocal()} min={aISODate(trf.fecha_envio) || undefined}
                onChange={e => setFechaRecepcion(e.target.value)}
                className={textaCls} />
              <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
                {aISODate(trf.fecha_envio) === hoyLocal()
                  ? 'La mercadería salió hoy, así que hoy es la única fecha posible.'
                  : 'Cambiala si la mercadería llegó un día anterior'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-500 dark:text-zinc-400 mb-1">Observaciones</label>
              <textarea rows={2} value={obs} onChange={e => setObs(e.target.value)}
                className={`${textaCls} resize-none`} placeholder="Opcional…" />
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={accion} disabled={procesando || !fechaRecepcion || recvItems.some(it => it.series.length > 0 && it.seleccion.length < Math.round(Number(it.cantidad_a_recibir) || 0))}
                className="flex-1 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-500 disabled:opacity-60 text-zinc-900 font-semibold text-sm transition-colors">
                {procesando ? 'Procesando…' : 'Confirmar recepción'}
              </button>
              <button onClick={() => setModal(null)}
                className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Anular */}
      {modal === 'anular' && (
        <Modal titulo="Anular transferencia" onClose={() => { setModal(null); setMotivoAnular(''); }}>
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {['EN_TRANSITO', 'PARCIAL'].includes(trf.estado)
                ? 'Al anular, el stock que ya salió y no fue recibido volverá al depósito origen. Esta acción no se puede revertir.'
                : '¿Confirmás la anulación de esta transferencia?'}
            </p>
            <div>
              <label className="block text-sm font-semibold text-red-700 dark:text-red-400 mb-1">Motivo de anulación</label>
              <textarea
                value={motivoAnular}
                onChange={e => setMotivoAnular(e.target.value)}
                rows={2}
                placeholder="Describe el motivo..."
                className="w-full border border-red-200 dark:border-red-800/40 rounded-xl px-3 py-2 text-sm bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-400 resize-none"
              />
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-2">
              <button onClick={accion} disabled={procesando || !motivoAnular.trim()}
                className="flex-1 py-2 rounded-xl bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white font-semibold text-sm transition-colors">
                {procesando ? 'Anulando…' : 'Confirmar anulación'}
              </button>
              <button onClick={() => { setModal(null); setMotivoAnular(''); }}
                className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors">
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Elegir series */}
      {modalSeries && (
        <Modal titulo={`Series — ${modalSeries.producto_nombre}`} onClose={() => setModalSeries(null)}>
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {modalSeries.emitida
                ? `Agregá un número de serie a esta línea (${modalSeries.yaCargadas.length}/${fmtCant(modalSeries.cantidad)} cargadas).`
                : `Elegí o escribí hasta ${fmtCant(modalSeries.cantidad)} serie(s) para esta línea.`}
            </p>

            {modalSeries.emitida && modalSeries.ubicDisp.length === 0 && (
              <p className="text-sm text-red-500">
                No se pueden cargar series en una transferencia en estado {trf.estado}.
              </p>
            )}

            {/* Dónde está la unidad: en PARCIAL conviven las tres, y sólo quien
                tiene el equipo en la mano sabe cuál es. Con una sola, no se
                pregunta. */}
            {modalSeries.emitida && modalSeries.ubicDisp.length > 1 && (
              <div>
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">¿Dónde está la unidad?</p>
                <div className="flex gap-2 flex-wrap">
                  {modalSeries.ubicDisp.map(u => (
                    <button key={u} type="button" onClick={() => cambiarUbicacion(u)}
                      className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                        modalSeries.ubicacion === u
                          ? 'border-amber-400 bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                          : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                      }`}>
                      {u === 'ORIGEN' ? 'Todavía en el origen' : u === 'TRANSITO' ? 'Ya despachada, viajando' : 'Ya recibida en el destino'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {modalSeries.ubicDisp.length > 0 && (
              <div>
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">Escribir el número de serie</p>
                <div className="flex gap-2">
                  <input value={modalSeries.numeroNuevo}
                    onChange={e => setModalSeries(prev => ({ ...prev, numeroNuevo: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key !== 'Enter' || lineaLlena || !modalSeries.numeroNuevo.trim()) return;
                      e.preventDefault();
                      agregarSerie({ numero_serie: modalSeries.numeroNuevo.trim() });
                    }}
                    placeholder="Ej. SN-123456"
                    disabled={lineaLlena}
                    className="flex-1 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 disabled:opacity-50 text-sm font-mono text-zinc-800 dark:text-zinc-200" />
                  <button type="button"
                    onClick={() => agregarSerie({ numero_serie: modalSeries.numeroNuevo.trim() })}
                    disabled={modalSeries.guardando || lineaLlena || !modalSeries.numeroNuevo.trim()}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-semibold text-sm transition-colors">
                    Agregar
                  </button>
                </div>
                {!permiteElegirExistente(modalSeries.ubicacion) && (
                  <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                    Una unidad que ya salió no tiene series libres para elegir: hay que escribir el número.
                  </p>
                )}
                {!modalSeries.emitida && !lineaLlena && (
                  <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                    El número se crea apenas lo agregás y queda marcado abajo, aunque todavía no guardes.
                  </p>
                )}
                {lineaLlena && (
                  <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                    Ya hay una serie por cada unidad: quitá una para escribir otra.
                  </p>
                )}
              </div>
            )}
            {seriesQuitables.length > 0 && (
              <div>
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  {modalSeries.emitida ? 'Ya cargadas en esta línea' : 'Números escritos a mano'}
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2">
                  {seriesQuitables.map(s => (
                    <div key={s.id_serie}
                      className="flex items-center justify-between gap-2 text-sm px-2 py-1.5 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800">
                      <span className="font-mono text-zinc-700 dark:text-zinc-300">{s.numero_serie}</span>
                      <button type="button" onClick={() => quitarSerie(s.id_serie)}
                        disabled={modalSeries.guardando}
                        className="text-[11px] px-2 py-1 rounded-lg border border-zinc-300 dark:border-zinc-600 text-zinc-600 dark:text-zinc-400 font-medium disabled:opacity-60 hover:bg-red-50 hover:text-red-600 hover:border-red-300 dark:hover:bg-red-900/20 transition-colors">
                        Quitar
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="max-h-60 overflow-y-auto space-y-1 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2">
              {modalSeries.cargando ? (
                <p className="text-xs text-zinc-400 text-center py-2">Cargando series…</p>
              ) : modalSeries.disponibles.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-2">Sin series disponibles en este depósito</p>
              ) : (
                modalSeries.emitida ? (
                  // Las que ya están en esta línea no se vuelven a ofrecer:
                  // listarDisponibles las incluye a propósito para el modo
                  // borrador, donde se desmarcan.
                  modalSeries.disponibles
                    .filter(s => !modalSeries.yaCargadas.some(y => y.id_serie === s.id_serie))
                    .map(s => (
                    <div key={s.id_serie}
                      className="flex items-center justify-between gap-2 text-sm px-2 py-1.5 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800">
                      <span className="font-mono text-zinc-700 dark:text-zinc-300">{s.numero_serie}</span>
                      <button type="button" onClick={() => agregarSerie({ id_serie: s.id_serie })}
                        disabled={modalSeries.guardando}
                        className="text-[11px] px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400 font-medium disabled:opacity-60 hover:bg-amber-50 dark:hover:bg-amber-900/20 transition-colors">
                        Agregar
                      </button>
                    </div>
                  ))
                ) : (
                modalSeries.disponibles.map(s => {
                  const marcada   = modalSeries.seleccion.includes(s.id_serie);
                  const bloqueada = !marcada && modalSeries.seleccion.length >= Number(modalSeries.cantidad);
                  return (
                    <label key={s.id_serie}
                      className={`flex items-center gap-2 text-sm px-2 py-1.5 rounded-lg cursor-pointer ${bloqueada ? 'opacity-40 cursor-not-allowed' : 'hover:bg-zinc-50 dark:hover:bg-zinc-800'}`}>
                      <input type="checkbox" checked={marcada} disabled={bloqueada}
                        onChange={() => toggleSerieModal(s.id_serie)} className="rounded accent-amber-500" />
                      <span className="font-mono text-zinc-700 dark:text-zinc-300">{s.numero_serie}</span>
                    </label>
                  );
                })
                )
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {modalSeries.emitida
                ? `Cargadas: ${modalSeries.yaCargadas.length}/${fmtCant(modalSeries.cantidad)}`
                : `Elegidas: ${modalSeries.seleccion.length}/${fmtCant(modalSeries.cantidad)}`}
            </p>
            {modalSeries.error && <p className="text-sm text-red-500">{modalSeries.error}</p>}
            <div className="flex gap-2 pt-1">
              {!modalSeries.emitida && (
                <button onClick={guardarSeriesModal} disabled={modalSeries.guardando || modalSeries.cargando}
                  className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-semibold text-sm transition-colors">
                  {modalSeries.guardando ? 'Guardando…' : 'Guardar series'}
                </button>
              )}
              <button onClick={() => setModalSeries(null)}
                className={`${modalSeries.emitida ? 'flex-1 justify-center' : ''} px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors`}>
                {modalSeries.emitida ? 'Cerrar' : 'Cancelar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
