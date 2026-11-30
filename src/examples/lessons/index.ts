import type { Lesson } from '../../core/model/types';
import { migrate } from '../../io/migrations';
import { repairLesson } from '../../io/validate';

import aluFlags from './alu-flags.lcirl';
import adders from './adders.lcirl';
import propagationDelay from './propagation-delay.lcirl';
import basicGates from './basic-gates.lcirl';
import deMorgan from './de-morgan.lcirl';
import multiplexers from './multiplexers.lcirl';
import decoders from './decoders.lcirl';
import srLatch from './sr-latch.lcirl';
import mooreVsMealy from './moore-vs-mealy.lcirl';
import busComputerProgram from './bus-computer-program.lcirl';
import cacheHitsAndMisses from './cache-hits-and-misses.lcirl';
import interleavedMemory from './interleaved-memory.lcirl';

const current = (doc: unknown): Lesson =>
  repairLesson(migrate(doc as Record<string, unknown>) as unknown as Lesson).lesson;

/** Lessons bundled with the app, over the example boards they name. */
export const BUILTIN_LESSONS: readonly Lesson[] = [
  current(aluFlags),
  current(adders),
  current(propagationDelay),
  current(basicGates),
  current(deMorgan),
  current(multiplexers),
  current(decoders),
  current(srLatch),
  current(mooreVsMealy),
  current(busComputerProgram),
  current(cacheHitsAndMisses),
  current(interleavedMemory),
];
