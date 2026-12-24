import api from '../api/axios';
export const transferenciasService = {
  getAll:  (params)       => api.get('/inventario/transferencias', { params }),
  getOne:  (id)           => api.get(`/inventario/transferencias/${id}`),
  create:  (data)         => api.post('/inventario/transferencias', data),
  update:  (id, data)     => api.put(`/inventario/transferencias/${id}`, data),
  emitir:  (id)           => api.post(`/inventario/transferencias/${id}/emitir`),
  enviar:  (id, data)     => api.post(`/inventario/transferencias/${id}/enviar`, data),
  recibir: (id, data)     => api.post(`/inventario/transferencias/${id}/recibir`, data),
  anular:  (id, data)     => api.post(`/inventario/transferencias/${id}/anular`, data),
  // Agrega UN número de serie a una línea, escrito o elegido. Sirve en
  // cualquier estado menos ANULADA, a diferencia de update(), que el backend
  // sólo acepta en BORRADOR.
  agregarSerieDetalle: (id, idDetalle, data) =>
    api.post(`/inventario/transferencias/${id}/detalle/${idDetalle}/series`, data),
  actualizarFechaLlegadaDetalle: (id, idDetalle, fecha_estim_llegada) =>
    api.put(`/inventario/transferencias/${id}/detalle/${idDetalle}/fecha-llegada`, { fecha_estim_llegada }),
};
