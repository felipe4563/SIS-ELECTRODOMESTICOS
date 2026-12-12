// Detección de versión nueva de la app (service worker de la PWA).
//
// Antes, al detectar una versión nueva se recargaba la página sola. El problema
// es que la recarga podía caer justo mientras alguien estaba cargando una
// compra o una venta, y se perdía lo escrito. Ahora la versión nueva se queda
// esperando y aparece un botón flotante: el usuario actualiza cuando quiere.
//
// Este módulo es el único que habla con el service worker; el botón solo se
// suscribe a los cambios de estado.

import { registerSW } from 'virtual:pwa-register';

const INTERVALO_REVISION = 10 * 60 * 1000; // 10 minutos

let hayVersionNueva = false;
let aplicar         = null;        // la función updateSW que devuelve registerSW
const oyentes       = new Set();

const avisar = () => oyentes.forEach(fn => fn());

/** Registra el service worker. Se llama una sola vez, al arrancar la app. */
export function iniciarDeteccionDeVersion() {
  aplicar = registerSW({
    onNeedRefresh() {
      hayVersionNueva = true;
      avisar();
    },
    onRegisteredSW(_url, registration) {
      // El navegador solo revisa si hay versión nueva al navegar; en una SPA
      // la pestaña puede quedar abierta horas sin navegar nunca, así que se
      // fuerza una revisión cada 10 minutos.
      if (!registration) return;
      setInterval(() => registration.update(), INTERVALO_REVISION);
    },
  });
}

/** Suscribe un oyente a los cambios. Devuelve la función para desuscribirse. */
export function suscribirVersion(fn) {
  oyentes.add(fn);
  return () => oyentes.delete(fn);
}

/** Para useSyncExternalStore: ¿hay una versión nueva esperando? */
export function getHayVersionNueva() {
  return hayVersionNueva;
}

/** Activa el service worker nuevo y recarga la página. */
export function aplicarActualizacion() {
  if (aplicar) aplicar(true);
  else window.location.reload();
}

// Ayuda para probar el botón en desarrollo, donde no hay service worker:
// ejecutar  __simularVersionNueva()  en la consola del navegador.
if (import.meta.env.DEV) {
  window.__simularVersionNueva = () => { hayVersionNueva = true; avisar(); };
}
