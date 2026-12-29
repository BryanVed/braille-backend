import { Injectable } from '@nestjs/common';
import { ContenidosService } from '../contenidos/contenidos.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { anotarPresentacion } from './avance.js';
import type { DatosDeLaPresentacion } from './presentacion.js';
import { SesionesPracticaService } from './sesiones-practica.service.js';
import { contarComoUso, momentoDe, signoDeOtroModulo } from './uso.js';

/** Los signos que se presentaron en una práctica (RF-48, RN-32). No se califican ni crean intentos. */
@Injectable()
export class PresentacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly practicas: SesionesPracticaService,
    private readonly contenidos: ContenidosService,
  ) {}

  /**
   * Presentar otra vez el signo cuenta como uso, sin cambiar el avance. Reenviar un aviso no suma nada. Los que no
   * dejaron la primera fecha no se reconocen: si venían del futuro, el uso avanza hasta su momento, un minuto a lo sumo.
   */
  async guardar(
    practicaId: string,
    personaId: string,
    { moduloId, signo, desdeInicioMs }: DatosDeLaPresentacion,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const practica = await this.practicas.bloquearLaQueAtiende(tx, practicaId, personaId);
        const ahora = new Date();
        const { realizadoEn, uso } = await momentoDe(tx, practica, desdeInicioMs, ahora);
        const modulo = await this.contenidos.modulo(tx, moduloId);
        const presentado = modulo?.signos.find(({ caracter }) => caracter === signo);
        if (!modulo || !presentado) throw signoDeOtroModulo('signo');
        if (await anotarPresentacion(tx, modulo, presentado.id, practica, realizadoEn, ahora))
          await contarComoUso(tx, practica, uso);
      },
      // Tras esperar un bloqueo, cada consulta ve lo que confirmó la otra transacción.
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
