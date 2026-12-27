import { createHash, randomBytes } from 'node:crypto';

/** 256 bits al azar, aptos para una cookie o una dirección. */
export const crearToken = (): string => randomBytes(32).toString('base64url');

/** Basta SHA-256, sin sal: el token tiene 256 bits al azar y no se puede adivinar. */
export const huellaDeToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
