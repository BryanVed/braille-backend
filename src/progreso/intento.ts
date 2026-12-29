import { z } from 'zod';

/** El entero mayor que admiten las columnas de tiempo. */
const MAXIMO_DE_MS = 2_147_483_647;

const mascara = z.int().min(1).max(63);
export const milisegundos = z.int().min(0).max(MAXIMO_DE_MS);
/** Un signo del catálogo. No admite caracteres de control, que la base rechaza. */
export const signo = z.string().regex(/^\P{C}{1,10}$/u);

const comunes = {
  id: z.uuid().toLowerCase().meta({
    description: 'Lo genera el sitio. Reenviar el intento con el mismo no lo guarda dos veces.',
  }),
  moduloId: z.uuid().toLowerCase().meta({ description: 'El módulo que se practica.' }),
  signoEsperado: signo.meta({ description: 'Como está en el catálogo: `d` o `punto-3`.' }),
  mascaraEsperada: mascara.meta({
    description: 'Los puntos del signo esperado: el bit i − 1 es el punto i, como en el protocolo.',
  }),
  desdeInicioMs: milisegundos.meta({
    description:
      'Cuándo respondió, en milisegundos desde el inicio de la práctica. El sitio parte de `transcurridoMs` ' +
      'y no usa el reloj del computador.',
  }),
  duracionMs: milisegundos.meta({
    description:
      'Cuánto tardó en responder, desde que se dio la consigna. Repetirla no reinicia la cuenta.',
  }),
};

const conPuntos = {
  mascaraRespuesta: mascara.meta({ description: 'Los puntos que marcó.' }),
  origen: z.enum(['BOTONES', 'TECLADO']),
  orientacion: z.enum(['PIZARRA', 'DIRECTA']).meta({
    description: 'La que se usó. El teclado siempre va en `DIRECTA`.',
  }),
};

/** Sin mensaje propio: son fallas del sitio, que la persona no puede corregir. */
function rechazar(contexto: z.RefinementCtx, campo: string): void {
  contexto.addIssue({ code: 'custom', path: [campo] });
}

function revisarOrientacion(
  { origen, orientacion }: { origen: string; orientacion: string },
  contexto: z.RefinementCtx,
): void {
  if (origen === 'TECLADO' && orientacion === 'PIZARRA') rechazar(contexto, 'orientacion');
}

const intentoDePuntos = z
  .strictObject({
    ...comunes,
    ...conPuntos,
    actividad: z.enum(['IDENTIFICACION_PUNTO', 'DICTADO_PUNTO']),
    resultado: z.enum(['ACIERTO', 'ERROR']),
  })
  .superRefine(revisarOrientacion)
  .meta({ id: 'IntentoDePuntos' });

const intentoDeReconocimiento = z
  .strictObject({
    ...comunes,
    actividad: z.literal('RECONOCIMIENTO_SIGNO'),
    signoElegido: signo.meta({ description: 'El que eligió, como está en el catálogo.' }),
    resultado: z.enum(['ACIERTO', 'ERROR']),
  })
  .meta({ id: 'IntentoDeReconocimiento' });

const intentoDeEscritura = z
  .strictObject({
    ...comunes,
    ...conPuntos,
    actividad: z.literal('ESCRITURA_SIGNO'),
    resultado: z.enum(['ACIERTO', 'FALTANTE', 'SOBRANTE', 'ESPEJO', 'MIXTO']),
    modo: z.enum(['FORMACION', 'SIMULTANEO']).meta({
      description: 'Con los botones en `PIZARRA` solo se escribe en `FORMACION`.',
    }),
    tiempoCierreS: z.int().min(1).max(30).optional().meta({
      description: 'El que se usó, en segundos. Obligatorio en `FORMACION`; no va en `SIMULTANEO`.',
    }),
  })
  .superRefine((datos, contexto) => {
    const { origen, orientacion, modo, tiempoCierreS } = datos;
    revisarOrientacion(datos, contexto);
    if (origen === 'BOTONES' && orientacion === 'PIZARRA' && modo === 'SIMULTANEO')
      rechazar(contexto, 'modo');
    if ((modo === 'FORMACION') !== (tiempoCierreS !== undefined))
      rechazar(contexto, 'tiempoCierreS');
  })
  .meta({ id: 'IntentoDeEscritura' });

/** Un intento ya evaluado por el sitio (RF-23). Cada actividad lleva solo sus datos. */
export const esquemaIntento = z
  .discriminatedUnion('actividad', [intentoDePuntos, intentoDeReconocimiento, intentoDeEscritura])
  .meta({ id: 'DatosDelIntento' });
export type DatosDelIntento = z.infer<typeof esquemaIntento>;
