import { Response } from 'express';
import { AuthedRequest } from '../lib/auth';
import {
  ServicioCreateInput,
  ServicioUpdateInput,
  ServiciosService,
  ServiciosValidationError,
} from '../services/servicios.service';

function parsearBanderaSoft(valor: unknown): boolean {
  const candidato = Array.isArray(valor) ? valor[0] : valor;
  if (typeof candidato !== 'string') return false;
  const normalizado = candidato.trim().toLowerCase();
  return normalizado === '1' || normalizado === 'true';
}

function manejarErrorServicio(err: unknown, res: Response): void {
  if (err instanceof ServiciosValidationError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  throw err;
}

export class ServiciosController {
  static async listar(req: AuthedRequest, res: Response): Promise<void> {
    const orgId = req.org_id;
    if (!orgId) {
      res.status(401).json({ error: 'Organización no autorizada.' });
      return;
    }

    try {
      const data = await ServiciosService.listarServicios(orgId, {
        activo: req.query.activo,
        categoria: req.query.categoria,
        tipo_cobro: req.query.tipo_cobro,
        q: req.query.q,
      });
      res.status(200).json(data);
    } catch (err: unknown) {
      manejarErrorServicio(err, res);
    }
  }

  static async cargarBase(req: AuthedRequest, res: Response): Promise<void> {
    const orgId = req.org_id;
    if (!orgId) {
      res.status(401).json({ error: 'Organización no autorizada.' });
      return;
    }

    try {
      const result = await ServiciosService.cargarCatalogoBase(orgId);
      res.status(200).json(result);
    } catch (err: unknown) {
      manejarErrorServicio(err, res);
    }
  }

  static async crear(req: AuthedRequest, res: Response): Promise<void> {
    const orgId = req.org_id;
    if (!orgId) {
      res.status(401).json({ error: 'Organización no autorizada.' });
      return;
    }

    const input: ServicioCreateInput = req.body;

    try {
      const data = await ServiciosService.crearServicio(orgId, input);
      res.status(201).json(data);
    } catch (err: unknown) {
      manejarErrorServicio(err, res);
    }
  }

  static async actualizar(req: AuthedRequest, res: Response): Promise<void> {
    const orgId = req.org_id;
    if (!orgId) {
      res.status(401).json({ error: 'Organización no autorizada.' });
      return;
    }

    const input: ServicioUpdateInput = req.body;

    try {
      const data = await ServiciosService.actualizarServicio(orgId, req.params.id, input);
      res.status(200).json(data);
    } catch (err: unknown) {
      manejarErrorServicio(err, res);
    }
  }

  static async eliminar(req: AuthedRequest, res: Response): Promise<void> {
    const orgId = req.org_id;
    if (!orgId) {
      res.status(401).json({ error: 'Organización no autorizada.' });
      return;
    }

    const soft = parsearBanderaSoft(req.query.soft);

    try {
      const result = await ServiciosService.eliminarServicio(orgId, req.params.id, soft);
      res.status(200).json(result);
    } catch (err: unknown) {
      manejarErrorServicio(err, res);
    }
  }
}
