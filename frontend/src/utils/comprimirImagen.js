// Comprime una imagen en el navegador antes de subirla al servidor.
//
// Las fotos de un celular moderno pesan entre 3 y 12 MB, pero para una factura
// o un número de serie alcanza con mucho menos. Acá se reescala a un lado
// máximo y se reencoda como JPEG, así la subida es rápida incluso con datos
// móviles y el VPS no se llena de archivos gigantes.
//
// Si algo falla (formato raro, navegador sin canvas, imagen corrupta) se
// devuelve el archivo original: comprimir es una mejora, nunca un bloqueo.

const LADO_MAXIMO = 2000; // px del lado más largo
const CALIDAD     = 0.82; // calidad JPEG

const cargarImagen = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload  = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
  img.src = url;
});

export async function comprimirImagen(file, { ladoMaximo = LADO_MAXIMO, calidad = CALIDAD } = {}) {
  if (!file?.type?.startsWith('image/')) return file;
  // Los GIF animados perderían la animación y los SVG no son raster: se dejan tal cual.
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;

  try {
    const img = await cargarImagen(file);
    const escala = Math.min(1, ladoMaximo / Math.max(img.width, img.height));
    const ancho  = Math.round(img.width  * escala);
    const alto   = Math.round(img.height * escala);

    const canvas = document.createElement('canvas');
    canvas.width  = ancho;
    canvas.height = alto;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // Fondo blanco: un PNG con transparencia quedaría negro al pasar a JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ancho, alto);
    ctx.drawImage(img, 0, 0, ancho, alto);

    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', calidad));
    if (!blob || blob.size >= file.size) return file; // no mejoró nada

    const nombre = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nombre, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}
