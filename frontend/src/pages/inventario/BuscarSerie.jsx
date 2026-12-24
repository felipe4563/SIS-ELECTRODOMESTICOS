import { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { inventarioService } from '../../services/inventario.service';

const fmtFecha = s => s ? new Date(s).toLocaleDateString('es-BO') : '—';
const fmtMonto = n => Number(n ?? 0).toLocaleString('es-BO', { minimumFractionDigits: 2 });

// "hace 3 días", "hace 2 meses" — para ubicar rápido si la venta es de ayer o
// de hace un año, que es lo primero que se pregunta quien atiende un reclamo.
function haceCuanto(fecha) {
  if (!fecha) return '';
  // Por días de calendario, no por horas: una venta de ayer a la noche tiene
  // menos de 24 h pero no es "hoy".
  const aMedianoche = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dias = Math.round((aMedianoche(new Date()) - aMedianoche(new Date(fecha))) / 86400000);
  if (dias < 0) return '';
  if (dias === 0) return 'hoy';
  if (dias === 1) return 'ayer';
  if (dias < 30) return `hace ${dias} días`;
  const meses = Math.floor(dias / 30);
  if (meses < 24) return `hace ${meses} ${meses === 1 ? 'mes' : 'meses'}`;
  return `hace ${Math.floor(meses / 12)} años`;
}

const ESTADO_BADGE = {
  EN_STOCK:    { label: 'En stock',    cls: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
  EN_TRANSITO: { label: 'En tránsito', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' },
  VENDIDA:     { label: 'Vendida',     cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400' },
};

function Dato({ etiqueta, children }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-zinc-400 dark:text-zinc-500">{etiqueta}</p>
      <p className="text-sm text-zinc-800 dark:text-zinc-200">{children}</p>
    </div>
  );
}

function Resultado({ r }) {
  const badge = ESTADO_BADGE[r.estado] ?? { label: r.estado, cls: 'bg-zinc-100 text-zinc-600' };
  const p = r.producto;

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
      <div className="flex items-start gap-3 px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-base font-semibold text-zinc-900 dark:text-white break-all">{r.numero_serie}</p>
          <p className="text-sm text-zinc-700 dark:text-zinc-300 mt-0.5">{p.nombre}</p>
          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
            {[p.codigo_interno, p.marca, p.modelo, p.color].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={`shrink-0 text-[11px] font-medium px-2 py-1 rounded-full ${badge.cls}`}>{badge.label}</span>
      </div>

      <div className="px-5 py-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {r.estado === 'EN_STOCK' && (
          <Dato etiqueta="Está en">{r.deposito?.nombre ?? 'Depósito desconocido'}</Dato>
        )}

        {r.estado === 'EN_TRANSITO' && (
          <>
            <Dato etiqueta="Viajando">
              {r.transferencia ? `${r.transferencia.origen} → ${r.transferencia.destino}` : '—'}
            </Dato>
            <Dato etiqueta="Transferencia">
              {r.transferencia?.numero ?? '—'}
              {r.transferencia?.estado && (
                <span className="ml-1 text-[11px] text-zinc-400">({r.transferencia.estado.toLowerCase()})</span>
              )}
            </Dato>
          </>
        )}

        {r.estado === 'VENDIDA' && r.venta && (
          <>
            <Dato etiqueta="Vendida el">
              {fmtFecha(r.venta.fecha)}
              <span className="ml-1 text-[11px] text-zinc-400">{haceCuanto(r.venta.fecha)}</span>
            </Dato>
            <Dato etiqueta="Venta">
              <Link to={`/ventas/${r.venta.id_venta}`}
                className="text-yellow-600 hover:text-yellow-700 dark:text-yellow-400 underline">
                {r.venta.numero}
              </Link>
              {r.venta.estado && (
                <span className="ml-1 text-[11px] text-zinc-400">({r.venta.estado.toLowerCase()})</span>
              )}
            </Dato>
            {'cliente' in r.venta && <Dato etiqueta="Cliente">{r.venta.cliente || '—'}</Dato>}
            {'vendedor' in r.venta && <Dato etiqueta="Vendedor">{r.venta.vendedor || '—'}</Dato>}
            {'total' in r.venta && <Dato etiqueta="Total de la venta">Bs {fmtMonto(r.venta.total)}</Dato>}
            {!('cliente' in r.venta) && (
              <p className="sm:col-span-2 text-[11px] text-zinc-400 dark:text-zinc-500">
                Para ver el cliente, el vendedor y el total hace falta permiso de ventas.
              </p>
            )}
          </>
        )}

        {r.estado === 'VENDIDA' && !r.venta && (
          <Dato etiqueta="Vendida">No quedó registro de en qué venta salió.</Dato>
        )}
      </div>

      {r.venta?.devolucion && (
        <div className="px-5 py-3 border-t border-zinc-100 dark:border-zinc-800 bg-yellow-50 dark:bg-yellow-400/5">
          <p className="text-xs text-yellow-800 dark:text-yellow-300">
            {r.venta.devolucion === 'APROBADA'
              ? 'Esta venta tiene una devolución aprobada'
              : 'Esta venta tiene una devolución pendiente de aprobar'}
            <span className="block text-[11px] text-yellow-700/70 dark:text-yellow-300/60 mt-0.5">
              El sistema no sabe si lo que volvió fue esta unidad en particular.
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

export default function BuscarSerie() {
  const [numero, setNumero]   = useState('');
  const [buscando, setBuscando] = useState(false);
  const [error, setError]     = useState('');
  const [data, setData]       = useState(null); // { exacto, resultados, buscado }
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const buscar = async () => {
    const n = numero.trim();
    if (n.length < 3) { setError('Escribí al menos 3 caracteres del número de serie'); return; }
    setBuscando(true); setError(''); setData(null);
    try {
      const r = await inventarioService.buscarSerie(n);
      setData({ ...r.data, buscado: n });
    } catch (err) {
      setError(err.response?.data?.mensaje ?? 'Error al buscar el número de serie');
    } finally { setBuscando(false); }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Buscar número de serie</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Con el número del aparato en la mano: dónde está esa unidad, o en qué venta salió.
        </p>
      </div>

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4">
        <div className="flex flex-col sm:flex-row gap-2 sm:max-w-xl">
          <input
            ref={inputRef}
            type="text"
            value={numero}
            onChange={e => setNumero(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && buscar()}
            placeholder="N° de serie del aparato"
            className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-yellow-500/40"
          />
          <button
            onClick={buscar}
            disabled={buscando}
            className="px-4 py-2 rounded-lg bg-yellow-500 hover:bg-yellow-600 text-white font-medium disabled:opacity-50 whitespace-nowrap">
            {buscando ? 'Buscando…' : 'Buscar'}
          </button>
        </div>
        {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      </div>

      {data && data.resultados.length === 0 && (
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 px-5 py-6 text-center">
          <p className="text-zinc-800 dark:text-zinc-200">No encontramos ese número.</p>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Puede que esa unidad todavía no tenga su número de serie cargado en el sistema.
          </p>
        </div>
      )}

      {data && data.resultados.length > 0 && (
        <div className="space-y-3">
          {!data.exacto && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800/60 rounded-lg px-3 py-2">
              Ninguna unidad tiene exactamente ese número. Esto es lo que contiene “{data.buscado}”.
            </p>
          )}
          {data.resultados.length > 1 && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {data.resultados.length} unidades coinciden.
            </p>
          )}
          {data.resultados.map(r => <Resultado key={r.id_serie} r={r} />)}
        </div>
      )}
    </div>
  );
}
