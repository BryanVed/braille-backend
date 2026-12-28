import { Module } from '@nestjs/common';
import { ContenidosService } from './contenidos.service.js';

/** Metodologías, módulos y signos. Hoy solo dice cuál es la metodología predeterminada y cómo se llama cada una. */
@Module({ providers: [ContenidosService], exports: [ContenidosService] })
export class ContenidosModule {}
