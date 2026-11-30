import { afterEach, describe, expect, it } from 'vitest';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { useLessonStore } from '../lesson/lessonStore';
import { generateBlock } from './GenerateBoardDialog';

const initial = useCircuitStore.getState();

describe('Generate board refusals', () => {
  afterEach(() => {
    useCircuitStore.setState({
      powered: initial.powered,
      tabs: initial.tabs,
      activeTabId: initial.activeTabId,
    });
    useLessonStore.setState({ lesson: null });
  });

  it('is free on an idle board', () => {
    expect(generateBlock()).toBeNull();
  });

  it('is refused while powered', () => {
    useCircuitStore.setState({ powered: true });
    expect(generateBlock()).toBe('Power off the board in Circuit first.');
    expect(generateBlock('this')).toBe('Power off the board in Circuit first.');
  });

  it('is refused on a chip tab', () => {
    useCircuitStore.setState({
      tabs: [
        { id: 'board', kind: 'board' },
        {
          id: 't1',
          kind: 'def',
          defId: 'x',
          prefix: '',
          breadcrumb: 'x',
          baseline: null as never,
          saved: null as never,
        },
      ],
      activeTabId: 't1',
    });
    expect(generateBlock()).toMatch(/board tab/);
    expect(generateBlock('this')).toBe('Show the board tab in Circuit first.');
  });

  it('is refused while a lesson plays', () => {
    useLessonStore.setState({ lesson: {} as never });
    expect(generateBlock()).toBe('Close the lesson to edit the board.');
    expect(generateBlock('this')).toBe('Close the lesson to edit the board.');
  });
});
