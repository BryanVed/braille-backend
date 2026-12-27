export interface Aplazada {
  promesa: Promise<void>;
  resolver: () => void;
}

/** Una promesa que termina cuando la prueba lo decide, sin tiempos fijos. */
export function aplazada(): Aplazada {
  let resolver = (): void => {};
  const promesa = new Promise<void>((resolve) => (resolver = resolve));
  return { promesa, resolver };
}
