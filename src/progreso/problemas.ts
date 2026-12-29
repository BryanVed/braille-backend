const PROBLEMA = {
  type: { type: 'string', example: 'about:blank' },
  title: { type: 'string' },
  status: { type: 'integer' },
  detail: { type: 'string', description: 'Para leerlo a la persona.' },
  instance: { type: 'string' },
};
const OBLIGATORIOS = ['type', 'title', 'status', 'detail'];

/** Para OpenAPI: el 409 de un intento o de una presentación. */
export const CONTENIDO_DEL_CONFLICTO = {
  'application/problem+json': {
    schema: {
      type: 'object',
      required: OBLIGATORIOS,
      properties: {
        ...PROBLEMA,
        motivo: {
          type: 'string',
          enum: ['PRACTICA_TERMINADA'],
          description: 'Solo si la práctica ya había terminado.',
        },
      },
    },
  },
};

/** Para OpenAPI: el 422, con el dato que no coincide. */
export const CONTENIDO_INCOHERENTE = {
  'application/problem+json': {
    schema: {
      type: 'object',
      required: [...OBLIGATORIOS, 'errores'],
      properties: {
        ...PROBLEMA,
        errores: {
          type: 'array',
          items: {
            type: 'object',
            required: ['campo', 'mensaje'],
            properties: { campo: { type: 'string' }, mensaje: { type: 'string' } },
          },
        },
      },
    },
  },
};
