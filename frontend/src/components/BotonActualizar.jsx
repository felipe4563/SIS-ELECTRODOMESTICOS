import { useSyncExternalStore, useState } from 'react';
import { FaSyncAlt } from 'react-icons/fa';
import { suscribirVersion, getHayVersionNueva, aplicarActualizacion } from '../lib/swUpdate';

// Botón flotante que aparece cuando hay una versión nueva de la app esperando.
// Se queda abajo a la derecha hasta que el usuario decide actualizar, así nadie
// pierde un formulario a medio llenar por una recarga sorpresa.
export default function BotonActualizar() {
  const hayVersionNueva = useSyncExternalStore(suscribirVersion, getHayVersionNueva);
  const [actualizando, setActualizando] = useState(false);

  if (!hayVersionNueva) return null;

  const actualizar = () => {
    setActualizando(true);
    aplicarActualizacion();
  };

  return (
    <button
      type="button"
      onClick={actualizar}
      disabled={actualizando}
      title="Hay una versión nueva del sistema. Tocá para actualizar."
      className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40
                 flex items-center gap-2 pl-3 pr-4 py-2.5 rounded-full
                 bg-amber-400 hover:bg-amber-500 text-zinc-900
                 text-sm font-semibold shadow-lg shadow-amber-500/30
                 ring-1 ring-amber-500/40 disabled:opacity-70
                 transition-colors"
    >
      <FaSyncAlt className={`w-4 h-4 ${actualizando ? 'animate-spin' : ''}`} />
      {actualizando ? 'Actualizando…' : 'Actualizar versión'}
    </button>
  );
}
