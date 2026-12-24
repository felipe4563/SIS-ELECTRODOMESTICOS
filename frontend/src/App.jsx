import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider }    from './contexts/AuthContext';
import { AbilityProvider } from './contexts/AbilityContext';
import { ThemeProvider }   from './contexts/ThemeContext';
import { EmpresaProvider } from './contexts/EmpresaContext';
import { SidebarProvider, useSidebar } from './contexts/SidebarContext';
import ProtectedRoute      from './components/ProtectedRoute';
import Sidebar, { BotonAbrirSidebar } from './components/sidebar';
import BotonActualizar   from './components/BotonActualizar';

// ── Páginas públicas ─────────────────────────────────────────────────────
import Login              from './pages/Login';
import SinPermiso         from './pages/SinPermiso';
import NotFound           from './pages/NotFound';
import CambiarContrasena  from './pages/CambiarContrasena';
import SelectorSucursal   from './pages/SelectorSucursal';
import ProductoPublico    from './pages/public/ProductoPublico';
import TestImpresoraBT    from './pages/TestImpresoraBT';

// ── Dashboard ────────────────────────────────────────────────────────────
import Dashboard from './pages/Dashboard';

// ── Usuarios y Roles ─────────────────────────────────────────────────────
import Usuarios  from './pages/usuarios/Usuarios';
import Roles     from './pages/usuarios/Roles';
import MiPerfil  from './pages/MiPerfil';

// ── Proveedores ──────────────────────────────────────────────────────────
import Proveedores     from './pages/proveedores/Proveedores';
import ProveedorDetalle from './pages/proveedores/ProveedorDetalle';

// ── Clientes ─────────────────────────────────────────────────────────────
import Clientes       from './pages/clientes/Clientes';
import ClienteDetalle from './pages/clientes/ClienteDetalle';

// ── Productos ─────────────────────────────────────────────────────────────
import Productos       from './pages/productos/Productos';
import ProductoDetalle from './pages/productos/ProductoDetalle';

// ── Catálogo maestros ────────────────────────────────────────────────────
import Marcas     from './pages/catalogo/Marcas';
import Categorias from './pages/catalogo/Categorias';
import Unidades   from './pages/catalogo/Unidades';

// ── Inventario ───────────────────────────────────────────────────────────
import StockConsolidado    from './pages/inventario/StockConsolidado';
import Kardex              from './pages/inventario/Kardex';
import BuscarSerie         from './pages/inventario/BuscarSerie';
import Alertas             from './pages/inventario/Alertas';
import Transferencias      from './pages/inventario/Transferencias';
import TransferenciaForm   from './pages/inventario/TransferenciaForm';
import TransferenciaDetalle from './pages/inventario/TransferenciaDetalle';
import TransferenciaImprimirDirecto from './pages/inventario/TransferenciaImprimirDirecto';
import Ajustes             from './pages/inventario/Ajustes';
import AjusteForm          from './pages/inventario/AjusteForm';
import AjusteDetalle       from './pages/inventario/AjusteDetalle';

// Compras
import Compras           from './pages/compras/Compras';
import CompraForm        from './pages/compras/CompraForm';
import CompraDetalle     from './pages/compras/CompraDetalle';
import CompraImprimirDirecto from './pages/compras/CompraImprimirDirecto';
import EtiquetasImprimir from './pages/productos/EtiquetasImprimir';

// ── Gastos ────────────────────────────────────────────────────────────────────
import Gastos from './pages/gastos/Gastos';

// ── Caja ─────────────────────────────────────────────────────────────────────
import Caja          from './pages/caja/Caja';
import ResumenCajas  from './pages/caja/ResumenCajas';
import ArqueoDetalle from './pages/caja/ArqueoDetalle';
import ArqueoImprimirDirecto from './pages/caja/ArqueoImprimirDirecto';
import LibroCaja     from './pages/caja/LibroCaja';

// ── Reportes ──────────────────────────────────────────────────────────────────
import Reportes from './pages/reportes/Reportes';

// ── Auditoría ─────────────────────────────────────────────────────────────────
import Auditoria from './pages/auditoria/Auditoria';
import MiAsistencia from './pages/asistencia/MiAsistencia';
import Asistencia from './pages/asistencia/Asistencia';

// ── Herramientas ───────────────────────────────────────────────────────────────
import Herramientas from './pages/herramientas/Herramientas';
import ExcelImport  from './pages/herramientas/ExcelImport';
import CatalogoPDF  from './pages/herramientas/CatalogoPDF';

// ── Combos y Promociones ──────────────────────────────────────────────────────
import Combos      from './pages/combos/Combos';
import Promociones from './pages/promociones/Promociones';

// ── Cotizaciones ──────────────────────────────────────────────────────────────
import Cotizaciones       from './pages/cotizaciones/Cotizaciones';
import CotizacionForm     from './pages/cotizaciones/CotizacionForm';
import CotizacionDetalle  from './pages/cotizaciones/CotizacionDetalle';
import CotizacionPDF      from './pages/cotizaciones/CotizacionPDF';
import CotizacionImprimir from './pages/cotizaciones/CotizacionImprimir';

// ── Cobros ────────────────────────────────────────────────────────────────────
import Cobros      from './pages/cobros/Cobros';
import CobroRecibo from './pages/cobros/CobroRecibo';

// ── Servicio Técnico ─────────────────────────────────────────────────────────
import ServicioTecnico         from './pages/servicioTecnico/ServicioTecnico';
import ServicioTecnicoForm     from './pages/servicioTecnico/ServicioTecnicoForm';
import ServicioTecnicoDetalle  from './pages/servicioTecnico/ServicioTecnicoDetalle';
import ServicioTecnicoImprimirDirecto from './pages/servicioTecnico/ServicioTecnicoImprimirDirecto';
import TecnicosExternos        from './pages/servicioTecnico/TecnicosExternos';

// ── Ventas ────────────────────────────────────────────────────────────────────
import Ventas        from './pages/ventas/Ventas';
import VentaForm     from './pages/ventas/VentaForm';
import VentaDetalle  from './pages/ventas/VentaDetalle';
import VentaImprimir from './pages/ventas/VentaImprimir';

// ── Configuración base ───────────────────────────────────────────────────
import Empresa      from './pages/configuracion/Empresa';
import Sucursales   from './pages/configuracion/Sucursales';
import Depositos    from './pages/configuracion/Depositos';
import Monedas      from './pages/configuracion/Monedas';
import TiposCambio  from './pages/configuracion/TiposCambio';
import Bancos      from './pages/configuracion/Bancos';
import Impuestos   from './pages/configuracion/Impuestos';

// ── Layout ───────────────────────────────────────────────────────────────
function AppLayout({ children }) {
  const { colapsado } = useSidebar();
  return (
    <div className="flex h-screen overflow-hidden bg-gray-100 dark:bg-zinc-950 transition-colors duration-300">
      <Sidebar />
      <div className="flex flex-col flex-1 min-w-0">
        {/* Fila real (no superpuesta) con el botón para reabrir el sidebar colapsado — solo desktop */}
        {colapsado && (
          <div className="hidden lg:flex items-center h-14 px-4 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-950 transition-colors duration-300">
            <BotonAbrirSidebar />
          </div>
        )}
        <main className="flex-1 overflow-y-auto bg-gray-100 dark:bg-zinc-950 transition-colors duration-300">
          <div className="pt-16 lg:pt-0 px-4 sm:px-6 py-4 sm:py-6 min-h-full">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

function PageRoute({ action, subject, orAction, anyOf, children }) {
  return (
    <ProtectedRoute action={action} subject={subject} orAction={orAction} anyOf={anyOf}>
      <AppLayout>{children}</AppLayout>
    </ProtectedRoute>
  );
}

// ── App ──────────────────────────────────────────────────────────────────
export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <AbilityProvider>
            <EmpresaProvider>
            <SidebarProvider>
            <Routes>

              {/* Rutas públicas */}
              <Route path="/login"       element={<Login />} />
              <Route path="/sin-permiso" element={<SinPermiso />} />

              {/* Producto público — sin login */}
              <Route path="/p/:codigo" element={<ProductoPublico />} />

              {/* Página descartable para probar conexión Web Bluetooth con impresoras */}
              <Route path="/test-impresora-bt" element={<TestImpresoraBT />} />

              {/* Cambiar contraseña (requiere sesión) */}
              <Route path="/cambiar-contrasena" element={
                <ProtectedRoute><CambiarContrasena /></ProtectedRoute>
              } />

              {/* Selector de sucursal (requiere sesión) */}
              <Route path="/seleccionar-sucursal" element={
                <ProtectedRoute><SelectorSucursal /></ProtectedRoute>
              } />

              {/* Dashboard */}
              <Route path="/dashboard" element={
                <PageRoute action="ver" subject="dashboard" orAction="ver_todas_sucursales">
                  <Dashboard />
                </PageRoute>
              } />

              {/* ── Configuración base ─────────────────────────────────── */}
              <Route path="/configuracion/empresa" element={
                <PageRoute action="ver" subject="empresa">
                  <Empresa />
                </PageRoute>
              } />
              <Route path="/configuracion/sucursales" element={
                <PageRoute action="ver" subject="sucursales">
                  <Sucursales />
                </PageRoute>
              } />
              <Route path="/configuracion/depositos" element={
                <PageRoute action="ver" subject="depositos">
                  <Depositos />
                </PageRoute>
              } />
              <Route path="/configuracion/monedas" element={
                <PageRoute action="ver" subject="monedas">
                  <Monedas />
                </PageRoute>
              } />
              <Route path="/configuracion/tipos-cambio" element={
                <PageRoute action="ver" subject="tipos_cambio">
                  <TiposCambio />
                </PageRoute>
              } />
              <Route path="/configuracion/bancos" element={
                <PageRoute action="ver" subject="bancos">
                  <Bancos />
                </PageRoute>
              } />
              <Route path="/configuracion/impuestos" element={
                <PageRoute action="ver" subject="impuestos">
                  <Impuestos />
                </PageRoute>
              } />

              {/* ── Usuarios y Roles ───────────────────────────────────── */}
              <Route path="/usuarios" element={
                <PageRoute action="ver" subject="usuarios">
                  <Usuarios />
                </PageRoute>
              } />
              <Route path="/usuarios/roles" element={
                <PageRoute action="ver" subject="roles">
                  <Roles />
                </PageRoute>
              } />

              {/* ── Proveedores ───────────────────────────────────────── */}
              <Route path="/proveedores" element={
                <PageRoute action="ver" subject="proveedores">
                  <Proveedores />
                </PageRoute>
              } />
              <Route path="/proveedores/:id" element={
                <PageRoute action="ver" subject="proveedores">
                  <ProveedorDetalle />
                </PageRoute>
              } />

              {/* ── Clientes ──────────────────────────────────────────── */}
              <Route path="/clientes" element={
                <PageRoute action="ver" subject="clientes">
                  <Clientes />
                </PageRoute>
              } />
              <Route path="/clientes/:id" element={
                <PageRoute action="ver" subject="clientes">
                  <ClienteDetalle />
                </PageRoute>
              } />

              {/* ── Productos ─────────────────────────────────────────── */}
              <Route path="/productos" element={
                <PageRoute action="ver" subject="productos">
                  <Productos />
                </PageRoute>
              } />
              <Route path="/productos/etiquetas" element={
                <ProtectedRoute action="ver" subject="productos">
                  <EtiquetasImprimir />
                </ProtectedRoute>
              } />
              <Route path="/productos/:id" element={
                <PageRoute action="ver" subject="productos">
                  <ProductoDetalle />
                </PageRoute>
              } />

              {/* ── Catálogo maestros ──────────────────────────────────── */}
              <Route path="/catalogo/marcas" element={
                <PageRoute action="ver" subject="marcas">
                  <Marcas />
                </PageRoute>
              } />
              <Route path="/catalogo/categorias" element={
                <PageRoute action="ver" subject="categorias">
                  <Categorias />
                </PageRoute>
              } />
              <Route path="/catalogo/unidades" element={
                <PageRoute action="ver" subject="unidades">
                  <Unidades />
                </PageRoute>
              } />

              {/* ── Inventario ────────────────────────────────────────── */}
              <Route path="/inventario/stock" element={
                <PageRoute action="ver" subject="inventario">
                  <StockConsolidado />
                </PageRoute>
              } />
              <Route path="/inventario/buscar-serie" element={
                <PageRoute action="ver" subject="inventario">
                  <BuscarSerie />
                </PageRoute>
              } />
              <Route path="/inventario/kardex" element={
                <PageRoute action="ver_kardex" subject="inventario">
                  <Kardex />
                </PageRoute>
              } />
              <Route path="/inventario/alertas" element={
                <PageRoute action="alertas_ver" subject="inventario">
                  <Alertas />
                </PageRoute>
              } />

              {/* Compras */}
              <Route path="/compras" element={
                <PageRoute action="ver" subject="compras"><Compras /></PageRoute>
              } />
              <Route path="/compras/nueva" element={
                <PageRoute action="crear_pre_pedido" subject="compras"><CompraForm /></PageRoute>
              } />
              <Route path="/compras/:id" element={
                <PageRoute action="ver" subject="compras"><CompraDetalle /></PageRoute>
              } />
              <Route path="/compras/:id/editar" element={
                <PageRoute action="editar_pre_pedido" subject="compras"><CompraForm /></PageRoute>
              } />
              <Route path="/compras/:id/imprimir" element={
                <PageRoute action="imprimir" subject="compras"><CompraImprimirDirecto /></PageRoute>
              } />
              <Route path="/compras/:id/etiquetas" element={
                <ProtectedRoute action="ver" subject="compras">
                  <EtiquetasImprimir />
                </ProtectedRoute>
              } />

              {/* Transferencias */}
              <Route path="/inventario/transferencias" element={
                <PageRoute action="ver" subject="inventario"><Transferencias /></PageRoute>
              } />
              <Route path="/inventario/transferencias/nueva" element={
                <PageRoute action="transferir_solicitar" subject="inventario"><TransferenciaForm /></PageRoute>
              } />
              <Route path="/inventario/transferencias/:id/editar" element={
                <PageRoute action="transferir_solicitar" subject="inventario"><TransferenciaForm /></PageRoute>
              } />
              <Route path="/inventario/transferencias/:id" element={
                <PageRoute action="ver" subject="inventario"><TransferenciaDetalle /></PageRoute>
              } />
              <Route path="/inventario/transferencias/:id/imprimir" element={
                <PageRoute action="ver" subject="inventario"><TransferenciaImprimirDirecto /></PageRoute>
              } />
              <Route path="/inventario/transferencias/:id/etiquetas" element={
                <ProtectedRoute action="ver" subject="inventario">
                  <EtiquetasImprimir />
                </ProtectedRoute>
              } />

              {/* Ajustes de inventario */}
              <Route path="/inventario/ajustes" element={
                <PageRoute action="ver" subject="inventario"><Ajustes /></PageRoute>
              } />
              <Route path="/inventario/ajustes/nuevo" element={
                <PageRoute action="ajuste_crear" subject="inventario"><AjusteForm /></PageRoute>
              } />
              <Route path="/inventario/ajustes/:id" element={
                <PageRoute action="ver" subject="inventario"><AjusteDetalle /></PageRoute>
              } />
              <Route path="/inventario/ajustes/:id/editar" element={
                <PageRoute action="ajuste_crear" subject="inventario"><AjusteForm /></PageRoute>
              } />

              {/* ── Combos y Promociones ──────────────────────────────── */}
              <Route path="/combos" element={
                <PageRoute action="ver" subject="combos"><Combos /></PageRoute>
              } />
              <Route path="/promociones" element={
                <PageRoute action="ver" subject="promociones"><Promociones /></PageRoute>
              } />

              {/* ── Cotizaciones ──────────────────────────────────────── */}
              <Route path="/cotizaciones" element={
                <PageRoute action="ver" subject="cotizaciones"><Cotizaciones /></PageRoute>
              } />
              <Route path="/cotizaciones/nueva" element={
                <PageRoute action="crear" subject="cotizaciones"><CotizacionForm /></PageRoute>
              } />
              <Route path="/cotizaciones/:id" element={
                <PageRoute action="ver" subject="cotizaciones"><CotizacionDetalle /></PageRoute>
              } />
              <Route path="/cotizaciones/:id/editar" element={
                <PageRoute action="editar" subject="cotizaciones"><CotizacionForm /></PageRoute>
              } />
              <Route path="/cotizaciones/:id/imprimir" element={
                <PageRoute action="imprimir" subject="cotizaciones"><CotizacionImprimir /></PageRoute>
              } />
              <Route path="/cotizaciones/:id/pdf" element={
                <PageRoute action="ver" subject="cotizaciones"><CotizacionPDF /></PageRoute>
              } />

              {/* ── Cobros ────────────────────────────────────────────── */}
              <Route path="/cobros" element={
                <PageRoute action="ver" subject="cobros"><Cobros /></PageRoute>
              } />
              <Route path="/cobros/:id/recibo" element={
                <PageRoute action="imprimir" subject="cobros"><CobroRecibo /></PageRoute>
              } />

              {/* ── Ventas ────────────────────────────────────────────── */}
              <Route path="/ventas" element={
                <PageRoute anyOf={[['ver_propias','ventas'],['ver_sucursal','ventas'],['ver_todas','ventas']]}><Ventas /></PageRoute>
              } />
              <Route path="/ventas/nueva" element={
                <PageRoute anyOf={[['crear_menor','ventas'],['crear_mayor','ventas']]}><VentaForm /></PageRoute>
              } />
              <Route path="/ventas/:id" element={
                <PageRoute anyOf={[['ver_propias','ventas'],['ver_sucursal','ventas'],['ver_todas','ventas']]}><VentaDetalle /></PageRoute>
              } />
              <Route path="/ventas/:id/editar" element={
                <PageRoute action="editar_borrador" subject="ventas"><VentaForm /></PageRoute>
              } />
              <Route path="/ventas/:id/imprimir" element={
                <PageRoute action="imprimir" subject="ventas"><VentaImprimir /></PageRoute>
              } />
              <Route path="/ventas/:id/etiquetas" element={
                <ProtectedRoute action="imprimir" subject="ventas">
                  <EtiquetasImprimir />
                </ProtectedRoute>
              } />

              {/* ── Servicio Técnico ─────────────────────────────────── */}
              <Route path="/servicio-tecnico" element={
                <PageRoute anyOf={[['ver','servicio_tecnico'],['ver_todas','servicio_tecnico']]}>
                  <ServicioTecnico />
                </PageRoute>
              } />
              <Route path="/servicio-tecnico/nueva" element={
                <PageRoute action="crear" subject="servicio_tecnico">
                  <ServicioTecnicoForm />
                </PageRoute>
              } />
              <Route path="/servicio-tecnico/tecnicos" element={
                <PageRoute anyOf={[['ver','servicio_tecnico'],['ver_todas','servicio_tecnico'],['gestionar_tecnicos','servicio_tecnico']]}>
                  <TecnicosExternos />
                </PageRoute>
              } />
              <Route path="/servicio-tecnico/:id" element={
                <PageRoute anyOf={[['ver','servicio_tecnico'],['ver_todas','servicio_tecnico']]}>
                  <ServicioTecnicoDetalle />
                </PageRoute>
              } />
              <Route path="/servicio-tecnico/:id/editar" element={
                <PageRoute action="editar" subject="servicio_tecnico">
                  <ServicioTecnicoForm />
                </PageRoute>
              } />
              <Route path="/servicio-tecnico/:id/imprimir" element={
                <PageRoute action="imprimir" subject="servicio_tecnico">
                  <ServicioTecnicoImprimirDirecto />
                </PageRoute>
              } />

              {/* ── Gastos ───────────────────────────────────────────── */}
              <Route path="/gastos" element={
                <PageRoute action="ver" subject="gastos"><Gastos /></PageRoute>
              } />

              {/* ── Caja ─────────────────────────────────────────────── */}
              <Route path="/caja/resumen" element={
                <PageRoute anyOf={[['ver','caja'],['ver','cobros'],['ver','bancos']]}><ResumenCajas /></PageRoute>
              } />
              <Route path="/caja" element={
                <PageRoute action="ver" subject="caja"><Caja /></PageRoute>
              } />
              <Route path="/caja/arqueos/:id" element={
                <PageRoute action="ver_arqueo_propio" subject="caja"><ArqueoDetalle /></PageRoute>
              } />
              <Route path="/caja/arqueos/:id/imprimir" element={
                <PageRoute action="ver_arqueo_propio" subject="caja"><ArqueoImprimirDirecto /></PageRoute>
              } />
              <Route path="/caja/libro" element={
                <PageRoute action="ver_libro" subject="caja"><LibroCaja /></PageRoute>
              } />

              {/* ── Reportes ─────────────────────────────────────────── */}
              <Route path="/reportes" element={
                <PageRoute action="ver" subject="reportes"><Reportes /></PageRoute>
              } />

              {/* ── Auditoría ─────────────────────────────────────────── */}
              <Route path="/auditoria" element={
                <PageRoute action="ver" subject="auditoria"><Auditoria /></PageRoute>
              } />

              {/* ── Asistencia ────────────────────────────────────────── */}
              <Route path="/mi-asistencia" element={
                <PageRoute action="marcar" subject="asistencia"><MiAsistencia /></PageRoute>
              } />
              <Route path="/asistencia" element={
                <PageRoute action="ver" subject="asistencia"><Asistencia /></PageRoute>
              } />

              {/* ── Herramientas ──────────────────────────────────────── */}
              <Route path="/herramientas" element={
                <PageRoute action="ver" subject="herramientas"><Herramientas /></PageRoute>
              } />
              <Route path="/herramientas/excel" element={
                <PageRoute action="importar_productos" subject="excel"><ExcelImport /></PageRoute>
              } />
              <Route path="/herramientas/catalogo-pdf" element={
                <PageRoute action="ver" subject="herramientas"><CatalogoPDF /></PageRoute>
              } />

              {/* Mi perfil (solo requiere sesión) */}
              <Route path="/mi-perfil" element={
                <ProtectedRoute><AppLayout><MiPerfil /></AppLayout></ProtectedRoute>
              } />

              {/* Redirecciones */}
              <Route path="/"  element={<Navigate to="/dashboard" replace />} />
              <Route path="*"  element={<NotFound />} />

            </Routes>
            {/* Aparece solo cuando hay una versión nueva esperando */}
            <BotonActualizar />
            </SidebarProvider>
            </EmpresaProvider>
          </AbilityProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
