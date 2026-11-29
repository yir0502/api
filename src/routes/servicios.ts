import { Router } from 'express';
import { requireAuth } from '../lib/auth';
import { requireMembership } from '../lib/guard';
import { validateRequest } from '../lib/validate';
import { ServicioSchema, ServicioUpdateSchema } from '../lib/schemas';
import { asyncHandler } from '../lib/error';
import { ServiciosController } from '../controllers/servicios.controller';

const r = Router();

r.use(requireAuth, requireMembership);

r.get('/', asyncHandler(ServiciosController.listar));
r.post('/seed', asyncHandler(ServiciosController.cargarBase));
r.post('/', validateRequest(ServicioSchema), asyncHandler(ServiciosController.crear));
r.put('/:id', validateRequest(ServicioUpdateSchema), asyncHandler(ServiciosController.actualizar));
r.delete('/:id', asyncHandler(ServiciosController.eliminar));

export default r;
