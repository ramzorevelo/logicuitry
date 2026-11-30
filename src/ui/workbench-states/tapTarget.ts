import type { Hit } from '../../render/fsm/geometry';

export type TapTarget = { kind: 'state' | 'arrow'; id: string };

/**
 * What a touch tap names for a double-tap. The first tap selects an arrow, whose bend or loop
 * handle then sits over its label, so a second tap on that handle still names the arrow. An end
 * handle sits on a state's rim and names nothing.
 */
export function tapTarget(hit: Hit | null): TapTarget | null {
  if (hit?.kind !== 'handle') return hit;
  return hit.handle === 'bend' || hit.handle === 'loop' ? { kind: 'arrow', id: hit.id } : null;
}
