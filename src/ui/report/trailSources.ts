// Feeds the report trail from the stores that already hold the state, comparing named fields
// only: the sim replaces circuit state on every frame it runs, and none of that is an event.

import { COMPACT_QUERY } from '../compact';
import { useLessonStore } from '../lesson/lessonStore';
import { useShellStore } from '../store';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { trail } from './trail';

const VIEWPORT_SETTLE_MS = 500;

type Unsubscribe = () => void;

/** Subscribes the stores; returns the undo for tests. Installed once from main.tsx. */
export function installTrailSources(): Unsubscribe {
  const offs: Unsubscribe[] = [];

  offs.push(
    useShellStore.subscribe((s, prev) => {
      if (s.workbench !== prev.workbench) trail('workbench', s.workbench);
    }),
  );

  offs.push(
    useCircuitStore.subscribe((s, prev) => {
      if (s.powered !== prev.powered) trail('power', s.powered ? 'on' : 'off');
      if (s.running !== prev.running) trail('run', s.running ? 'on' : 'off');
      if (s.mode !== prev.mode) trail('mode', s.mode);
      if (s.tool.kind !== prev.tool.kind) trail('tool', s.tool.kind);
    }),
  );

  offs.push(
    useLessonStore.subscribe((s, prev) => {
      if (s.lesson !== prev.lesson)
        trail(
          s.lesson ? 'lesson open' : 'lesson close',
          s.lesson ? `${s.lesson.steps.length} steps` : undefined,
        );
      else if (s.lesson && s.step !== prev.step)
        trail('lesson step', `${s.step + 1}/${s.lesson.steps.length}`);
      if (s.autoplay !== prev.autoplay) trail('autoplay', s.autoplay ? 'start' : 'stop');
    }),
  );

  if (typeof window === 'undefined') return () => offs.forEach((off) => off());

  trail('load', `${window.innerWidth}x${window.innerHeight}`);

  const compact = window.matchMedia?.(COMPACT_QUERY);
  if (compact) {
    const onCompact = () => trail('compact', compact.matches ? 'on' : 'off');
    compact.addEventListener('change', onCompact);
    offs.push(() => compact.removeEventListener('change', onCompact));
  }

  let settle: number | undefined;
  const onResize = () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(
      () => trail('viewport', `${window.innerWidth}x${window.innerHeight}`),
      VIEWPORT_SETTLE_MS,
    );
  };
  window.addEventListener('resize', onResize);
  offs.push(() => window.removeEventListener('resize', onResize));

  const root = document.documentElement;
  const themes = new MutationObserver(() =>
    trail('theme', root.getAttribute('data-theme') ?? 'default'),
  );
  themes.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  offs.push(() => themes.disconnect());

  return () => offs.forEach((off) => off());
}
