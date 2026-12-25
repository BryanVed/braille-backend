import { conectar, ejecutar, sinGuardar } from './soporte/casos.js';
import { AHORA, ESTUDIANTE, PERSONAS } from './soporte/datos.js';

// El cliente usa los valores en mayúscula y la base los guarda en minúscula (Tabla 30 del modelo).
describe('Cliente de Prisma', () => {
  const db = conectar();
  afterAll(() => db.$disconnect());

  it('traduce las enumeraciones y aplica los valores por defecto del modelo', async () => {
    await sinGuardar(db, async (tx) => {
      await ejecutar(tx, PERSONAS);

      const preferencia = await tx.preferenciaEstudiante.create({
        data: { usuarioId: ESTUDIANTE, modoNarracion: 'VOZ_SITIO', actualizadoEn: AHORA },
      });
      const [fila] = await tx.$queryRaw<{ modo: string }[]>`
        SELECT modo_narracion::text AS modo FROM "PreferenciaEstudiante"`;

      expect(fila?.modo).toBe('voz_sitio');
      expect(preferencia).toMatchObject({
        modoNarracion: 'VOZ_SITIO',
        modoEscritura: 'FORMACION',
        orientacionBotones: 'PIZARRA',
        tiempoCierreS: 3,
        anunciarPunto: true,
        escalaTexto: 100,
      });
    });
  });
});
