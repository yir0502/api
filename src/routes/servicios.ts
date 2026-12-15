import { Router } from 'express';
import { requireAuth } from '../lib/auth';
import { requireMembership } from '../lib/guard';
import { validateRequest } from '../lib/validate';
import {
  ExpressReglasUpdateSchema,
  ServicioExtraSchema,
  ServicioExtraUpdateSchema,
  ServicioSchema,
  ServicioUpdateSchema,
} from '../lib/schemas';
import { asyncHandler } from '../lib/error';
import { ServiciosController } from '../controllers/servicios.controller';

const r = Router();

r.use(requireAuth, requireMembership);

r.get('/express-reglas', asyncHandler(ServiciosController.listarReglasExpress));
r.put(
  '/express-reglas',
  validateRequest(ExpressReglasUpdateSchema),
  asyncHandler(ServiciosController.guardarReglasExpress)
);

r.get('/extras', asyncHandler(ServiciosController.listarExtras));
r.post('/extras/seed', asyncHandler(ServiciosController.seedExtras));
r.post('/extras', validateRequest(ServicioExtraSchema), asyncHandler(ServiciosController.crearExtra));
r.put(
  '/extras/:id',
  validateRequest(ServicioExtraUpdateSchema),
  asyncHandler(ServiciosController.actualizarExtra)
);
r.delete('/extras/:id', asyncHandler(ServiciosController.eliminarExtra));

r.get('/', asyncHandler(ServiciosController.listar));
r.post('/seed', asyncHandler(ServiciosController.cargarBase));
r.post('/', validateRequest(ServicioSchema), asyncHandler(ServiciosController.crear));
r.put('/:id', validateRequest(ServicioUpdateSchema), asyncHandler(ServiciosController.actualizar));
r.delete('/:id', asyncHandler(ServiciosController.eliminar));

export default r;
