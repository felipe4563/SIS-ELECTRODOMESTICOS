import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt' (no 'autoUpdate'): la versión nueva queda esperando y la app
      // avisa, en vez de recargar la página sola. Con autoUpdate la recarga
      // podía caer justo mientras alguien cargaba una compra o una venta y se
      // perdía lo escrito. Ahora aparece el botón flotante "Actualizar versión"
      // (ver src/components/BotonActualizar.jsx) y el usuario elige cuándo.
      registerType: 'prompt',
      // El service worker se registra a mano desde src/lib/swUpdate.js.
      injectRegister: false,
      includeAssets: ['logo.png'],
      manifest: {
        name: 'Mega Electra',
        short_name: 'MegaElectra',
        description: 'Sistema de gestión Mega Electra',
        theme_color: '#1e40af',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: 'pwa-64x64.png',
            sizes: '64x64',
            type: 'image/png',
          },
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Sin esto, el service worker intercepta CUALQUIER navegación directa
        // (ej. abrir la URL de una imagen subida en una pestaña nueva) y
        // devuelve el index.html de la app en vez del archivo real.
        navigateFallbackDenylist: [/^\/uploads\//, /^\/api\//],
      },
    }),
  ],
  server: {
    // Permite acceder al dev server a través de un túnel de Cloudflare
    // (Host header distinto de localhost); Vite lo bloquea por defecto.
    allowedHosts: ['.trycloudflare.com'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-pdf':   ['@react-pdf/renderer'],
          'vendor-icons': ['react-icons'],
          'vendor-http':  ['axios'],
        },
      },
    },
  },
})
