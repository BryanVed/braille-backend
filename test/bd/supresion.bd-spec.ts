import type { Prisma } from '../../src/generated/prisma/client.js';
import { conectar, ejecutar, insertar, sinGuardar } from './soporte/casos.js';
import {
  AHORA,
  asignacion,
  autorizacion,
  CONTENIDO,
  ESTUDIANTE,
  GRUPO,
  habilitacion,
  id,
  intento,
  LETRA_D,
  MODULO,
  participacion,
  PERSONAS,
  sesion,
  SIMBOLOS,
  token,
} from './soporte/datos.js';

type Tx = Prisma.TransactionClient;

// RN-19 (RF-52): los pasos que la API hará en una sola transacción, con las filas de una persona en
// todas las tablas. Comprueba que las restricciones permiten ese orden. Todo se revierte.
describe('Supresión integral de una cuenta (RN-19)', () => {
  const db = conectar();
  afterAll(() => db.$disconnect());

  const deLaPersona = { usuarioId: ESTUDIANTE };
  const comoEstudiante = { estudianteId: ESTUDIANTE };

  const cuentaConHistorial = (tx: Tx) =>
    ejecutar(tx, [
      ...PERSONAS,
      ...CONTENIDO,
      ...SIMBOLOS,
      insertar('PreferenciaEstudiante', {
        usuario_id: ESTUDIANTE,
        alto_contraste: true,
        grupo_principal_id: GRUPO,
        actualizado_en: AHORA,
      }),
      token({ usuario_id: ESTUDIANTE }),
      autorizacion({ observaciones: 'Nota que podría identificar a la persona' }),
      participacion(),
      asignacion({ usuario_id: ESTUDIANTE }),
      habilitacion(),
      sesion({ id: id(1) }),
      insertar('ModuloSimbolo', { modulo_id: MODULO, simbolo_id: LETRA_D, orden: 1 }),
      intento(),
      insertar('RepeticionSesion', {
        sesion_id: id(1),
        modulo_id: MODULO,
        simbolo_id: LETRA_D,
        tiempo_desde_inicio_ms: 0,
        registrado_en: AHORA,
      }),
      insertar('ProgresoModulo', {
        usuario_id: ESTUDIANTE,
        modulo_id: MODULO,
        fase: 'lectura',
        estado: 'aprobado',
        fecha_inicio: AHORA,
        fecha_aprobacion: AHORA,
        sesion_aprobacion_id: id(1),
      }),
      insertar('ProgresoSignoModulo', {
        usuario_id: ESTUDIANTE,
        modulo_id: MODULO,
        simbolo_id: LETRA_D,
        actualizado_en: AHORA,
      }),
    ]);

  async function quitarDatosPersonales(tx: Tx): Promise<void> {
    await tx.usuario.update({
      where: { id: ESTUDIANTE },
      data: {
        nombreOSeudonimo: 'Cuenta suprimida',
        correo: null,
        contrasenaHash: null,
        codigoAccesoHash: null,
        edadDeclarada: null,
        seudonimoInvestigacion: null,
        estadoCuenta: 'ELIMINADA_O_ANONIMIZADA',
      },
    });
    await tx.preferenciaEstudiante.deleteMany({ where: deLaPersona });
    await tx.tokenRecuperacion.deleteMany({ where: deLaPersona });
    await tx.registroAutorizacion.updateMany({
      where: deLaPersona,
      data: { observaciones: null, fechaRetiro: new Date(), motivoCierre: 'RETIRO' },
    });
    await tx.participacionInvestigacion.updateMany({
      where: deLaPersona,
      data: { fechaRetiroMuestra: new Date() },
    });
    await tx.asignacionModulo.deleteMany({ where: deLaPersona });
  }

  it('la anonimización conserva los intentos sin datos personales', async () => {
    await sinGuardar(db, async (tx) => {
      await cuentaConHistorial(tx);
      await quitarDatosPersonales(tx);

      const cuenta = await tx.usuario.findUniqueOrThrow({ where: { id: ESTUDIANTE } });
      expect(cuenta).toMatchObject({ nombreOSeudonimo: 'Cuenta suprimida', edadDeclarada: null });
      expect(await tx.intento.count({ where: comoEstudiante })).toBe(1);
    });
  });

  it('la anonimización cambia el código que se anotó junto al video', async () => {
    await sinGuardar(db, async (tx) => {
      await cuentaConHistorial(tx);
      const anterior = await tx.sesionPractica.findUniqueOrThrow({ where: { id: id(1) } });
      await tx.sesionPractica.update({ where: { id: id(1) }, data: { codigoSesion: 'S-nuevo' } });

      const buscadas = { where: { codigoSesion: anterior.codigoSesion } };
      expect(await tx.sesionPractica.count(buscadas)).toBe(0);
    });
  });

  it('la eliminación respeta el orden de las claves foráneas', async () => {
    await sinGuardar(db, async (tx) => {
      await cuentaConHistorial(tx);
      await quitarDatosPersonales(tx);

      await tx.intento.deleteMany({ where: comoEstudiante });
      await tx.repeticionSesion.deleteMany({ where: { sesion: comoEstudiante } });
      await tx.progresoSignoModulo.deleteMany({ where: deLaPersona });
      await tx.progresoModulo.deleteMany({ where: deLaPersona });
      await tx.sesionPractica.deleteMany({ where: comoEstudiante });
      await tx.habilitacionInvestigacionAutonoma.deleteMany({ where: comoEstudiante });

      expect(await tx.sesionPractica.count({ where: comoEstudiante })).toBe(0);
    });
  });
});
