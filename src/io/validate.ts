// Schema validation on load. One Ajv 2020 instance holds the four draft-2020-12
// schemas from schemas/; refs resolve by $id (chip/board/lesson all $ref common).
// A file that fails validation is rejected loudly with path-qualified errors, so
// a bad file surfaces at load, never mid-class.

import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020';
import commonSchema from '../../schemas/common.schema.json';
import chipSchema from '../../schemas/chip.schema.json';
import boardSchema from '../../schemas/board.schema.json';
import lessonSchema from '../../schemas/lesson.schema.json';
import breadboardSchema from '../../schemas/breadboard.schema.json';
import fsmSchema from '../../schemas/fsm.schema.json';
import type { Breadboard } from '../core/breadboard/types';
import type { Machine, OutputBits } from '../core/fsm/types';
import type { LcirFormat } from './migrations';
import {
  isChipInstance,
  type BoardSequence,
  type Challenge,
  type Component,
  type Lesson,
} from '../core/model/types';
import { sequenceErrors } from '../core/model/sequence';
import { reservedNameError, signalSetError } from '../core/fsm/names';
import { challengeErrors } from '../core/challenge/challenge';
import { anyRamPreloadError, ramPreloadError } from '../core/sim/primitives/ram';
import { patternParamError } from '../core/sim/primitives/pattern';
import { repairPairs } from '../core/lesson/pairs';
import { withUntil } from '../core/lesson/annotations';

const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema(commonSchema);

const validators: Record<LcirFormat, ValidateFunction> = {
  'lcir.chip': ajv.compile(chipSchema),
  'lcir.board': ajv.compile(boardSchema),
  'lcir.lesson': ajv.compile(lessonSchema),
  'lcir.breadboard': ajv.compile(breadboardSchema),
  'lcir.fsm': ajv.compile(fsmSchema),
};

export type ValidationResult = { valid: true } | { valid: false; errors: string[] };

function readableErrors(errors: ErrorObject[] | null | undefined): string[] {
  if (!errors?.length) return ['unknown validation failure'];
  return errors.map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'is invalid'}`);
}

/** Validate a parsed document against the schema for its declared format. */
export function validateDocument(doc: unknown): ValidationResult {
  if (typeof doc !== 'object' || doc === null)
    return { valid: false, errors: ['(root) must be an object'] };
  const format = (doc as Record<string, unknown>)['format'];
  if (typeof format !== 'string' || !(format in validators))
    return { valid: false, errors: [`(root) unknown or missing format '${String(format)}'`] };
  const validate = validators[format as LcirFormat];
  if (!validate(doc)) return { valid: false, errors: readableErrors(validate.errors) };
  if (format === 'lcir.breadboard') {
    const errors = breadboardErrors(doc as Breadboard);
    return errors.length ? { valid: false, errors } : { valid: true };
  }
  if (format === 'lcir.fsm') {
    const errors = fsmErrors(doc as Machine);
    return errors.length ? { valid: false, errors } : { valid: true };
  }
  const errors = [
    ...paramErrors(doc as { components?: Component[] }),
    ...sequenceErrorsOf(doc as { sequence?: BoardSequence }),
    ...challengeErrorsOf(doc as { challenge?: Challenge }),
    ...(format === 'lcir.lesson' ? lessonErrors(doc as Lesson) : []),
  ];
  return errors.length ? { valid: false, errors } : { valid: true };
}

/** What the breadboard schema cannot express: unique ids, and holes only on boards that exist. */
function breadboardErrors(doc: Breadboard): string[] {
  const errors: string[] = [];
  const unique = (list: readonly { id: string }[], dir: string) => {
    const seen = new Set<string>();
    list.forEach((item, i) => {
      if (seen.has(item.id)) errors.push(`/${dir}/${i} reuses id '${item.id}'`);
      seen.add(item.id);
    });
  };
  unique(doc.boards, 'boards');
  unique(doc.parts, 'parts');
  unique(doc.jumpers, 'jumpers');
  const boardIds = new Set(doc.boards.map((b) => b.id));
  const onBoard = (at: string, board: string) => {
    if (!boardIds.has(board)) errors.push(`${at} names board '${board}', which does not exist`);
  };
  doc.parts.forEach((part, i) => {
    if (part.kind === 'dip' || part.kind === 'switch') {
      if (part.seat) onBoard(`/parts/${i}/seat`, part.seat.board);
    } else part.legs?.forEach((hole, j) => onBoard(`/parts/${i}/legs/${j}`, hole.board));
  });
  doc.jumpers.forEach((j, i) => {
    onBoard(`/jumpers/${i}/a`, j.a.board);
    onBoard(`/jumpers/${i}/b`, j.b.board);
  });
  return errors;
}

/** What the machine schema cannot express: unique ids and names, references that resolve,
 *  signal names the generator will not collide with, and output bits matching their width. */
export function fsmErrors(doc: Machine): string[] {
  const errors: string[] = [];
  const unique = (values: readonly string[], dir: string, what: string) => {
    const seen = new Set<string>();
    values.forEach((v, i) => {
      if (seen.has(v)) errors.push(`/${dir}/${i} reuses ${what} '${v}'`);
      seen.add(v);
    });
  };
  unique(
    doc.states.map((s) => s.id),
    'states',
    'id',
  );
  unique(
    doc.states.map((s) => s.name),
    'states',
    'name',
  );
  unique(
    doc.arrows.map((a) => a.id),
    'arrows',
    'id',
  );
  const stateIds = new Set(doc.states.map((s) => s.id));
  const needState = (at: string, id: string) => {
    if (!stateIds.has(id)) errors.push(`${at} names state '${id}', which does not exist`);
  };
  doc.arrows.forEach((a, i) => {
    needState(`/arrows/${i}/from`, a.from);
    needState(`/arrows/${i}/to`, a.to);
  });
  needState('/reset', doc.reset);

  const signals = [
    ...doc.inputs.map((name, i) => ({ name, at: `/inputs/${i}` })),
    ...doc.outputs.map((o, i) => ({ name: o.name, at: `/outputs/${i}/name` })),
  ];
  const seenSignals = new Set<string>();
  for (const { name, at } of signals) {
    if (seenSignals.has(name)) errors.push(`${at} reuses signal name '${name}'`);
    seenSignals.add(name);
    if (reservedNameError(name)) errors.push(`${at} name '${name}' is reserved`);
  }
  const clash = signalSetError(doc.inputs, doc.outputs);
  if (clash) errors.push(`/outputs ${clash} (a wide output's bits are names too)`);

  const widths = new Map(doc.outputs.map((o) => [o.name, o.width]));
  const checkBits = (at: string, bits: OutputBits | undefined) => {
    for (const [key, value] of Object.entries(bits ?? {})) {
      const width = widths.get(key);
      if (width === undefined) errors.push(`${at}/${key} is not a declared output`);
      else if (value.length !== width)
        errors.push(`${at}/${key} has ${value.length} bits, output '${key}' is ${width} wide`);
    }
  };
  doc.states.forEach((s, i) => checkBits(`/states/${i}/outputs`, s.outputs));
  doc.arrows.forEach((a, i) => checkBits(`/arrows/${i}/outputs`, a.outputs));

  for (const id of Object.keys(doc.encoding.codes ?? {})) needState(`/encoding/codes/${id}`, id);
  return errors;
}

function sequenceErrorsOf(doc: { sequence?: BoardSequence }): string[] {
  return doc.sequence ? sequenceErrors(doc.sequence) : [];
}

function challengeErrorsOf(doc: { challenge?: Challenge }): string[] {
  return doc.challenge ? challengeErrors(doc.challenge) : [];
}

/**
 * What the lesson schema cannot express: a predict step marks at most one
 * choice right, and annotation ids are unique across the lesson.
 */
export function lessonErrors(lesson: Lesson): string[] {
  const errors: string[] = [];
  const annotIds = new Set<string>();
  lesson.steps.forEach((step, i) => {
    const right = (step.choices ?? []).filter((c) => c.right).length;
    if (right > 1)
      errors.push(`/steps/${i}/choices marks ${right} choices right, at most one may be`);
    (step.annots ?? []).forEach((a, j) => {
      if (annotIds.has(a.id)) errors.push(`/steps/${i}/annots/${j} reuses annotation id '${a.id}'`);
      annotIds.add(a.id);
    });
  });
  return errors;
}

/** Values the schema cannot express: a RAM preload must parse for its size,
 *  and a chip instance's `contents` entry for some RAM size. */
function paramErrors(doc: { components?: Component[] }): string[] {
  const errors: string[] = [];
  (doc.components ?? []).forEach((comp, i) => {
    const name = comp.label || comp.id;
    if (comp.kind === 'pattern') {
      const bad = patternParamError(comp.params ?? {});
      if (bad) errors.push(`/components/${i}/params pattern ${name}: ${bad}`);
    }
    if (comp.kind === 'ram') {
      const bad = ramPreloadError(comp.params ?? {});
      if (bad) errors.push(`/components/${i}/params/preload RAM ${name}: ${bad}`);
    }
    if (!isChipInstance(comp)) return;
    for (const [key, text] of Object.entries(comp.contents ?? {})) {
      const bad = anyRamPreloadError(text);
      const pointer = key.replace(/~/g, '~0').replace(/\//g, '~1');
      if (bad) errors.push(`/components/${i}/contents/${pointer} chip ${name}, RAM ${key}: ${bad}`);
    }
  });
  return errors;
}

/**
 * Every predict directly followed by its answer, run on each lesson load after
 * validation. An inserted answer shifts the `until`s past it, and an annotation
 * that ended on its predict shows through the new answer, as a migrated one does.
 */
export function repairLesson(lesson: Lesson): { lesson: Lesson; repaired: boolean } {
  const { steps, inserted, repaired } = repairPairs(lesson.steps);
  if (!repaired) return { lesson, repaired };
  if (!inserted.length) return { lesson: { ...lesson, steps }, repaired };
  const added = new Set(inserted);
  const newIndex: number[] = [];
  steps.forEach((_, k) => {
    if (!added.has(k)) newIndex.push(k);
  });
  const endOf = (old: number): number => {
    const k = newIndex[Math.max(0, Math.min(newIndex.length - 1, old))]!;
    return added.has(k + 1) ? k + 1 : k;
  };
  const out = steps.map((step, k) => {
    const own = newIndex.indexOf(k);
    if (own < 0 || !step.annots?.length) return step;
    const annots = step.annots.map((a) => withUntil(a, k, endOf(a.until ?? own)));
    return { ...step, annots };
  });
  return { lesson: { ...lesson, steps: out }, repaired };
}
