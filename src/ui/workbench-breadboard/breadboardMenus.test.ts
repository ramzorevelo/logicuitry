import { describe, expect, it, vi } from 'vitest';
import type { Menu, MenuCommand } from '../menu/menuModel';
import { breadboardMenu, menusWhileBreadboardFront, SCHEMATIC_BEHIND } from './breadboardMenus';

const cmd = (id: string): MenuCommand => ({ id, label: id, run: () => {} });

describe('menusWhileBreadboardFront', () => {
  it('reroutes Undo, Redo and Delete to the breadboard and greys the schematic items', () => {
    const undo = vi.fn();
    const menus: Menu[] = [
      { id: 'file', items: [cmd('package'), cmd('newBreadboard')] },
      { id: 'edit', items: [cmd('undo'), cmd('redo'), cmd('delete'), cmd('copy')] },
      breadboardMenu(
        { open: true, front: true, powered: false, lessonActive: false },
        { update: () => {}, show: () => {}, close: () => {} },
      ),
    ];
    const out = menusWhileBreadboardFront(menus, {
      undo,
      redo: () => {},
      delete: () => {},
      canUndo: true,
      canRedo: false,
      canDelete: false,
    });
    const item = (menu: number, i: number) => out[menu]!.items[i] as MenuCommand;
    expect(item(0, 0)).toMatchObject({ disabled: true, title: SCHEMATIC_BEHIND });
    expect(item(0, 1).disabled).toBeUndefined();
    item(1, 0).run();
    expect(undo).toHaveBeenCalled();
    expect(item(1, 1).disabled).toBe(true);
    expect(item(1, 3).disabled).toBe(true);
    expect(item(2, 0).disabled).toBe(false);
  });
});

describe('breadboardMenu', () => {
  it('greys Update with no breadboard, while powered and during a lesson', () => {
    const run = { update: () => {}, show: () => {}, close: () => {} };
    const update = (s: Parameters<typeof breadboardMenu>[0]) =>
      (breadboardMenu(s, run).items[0] as MenuCommand).disabled;
    const base = { open: true, front: true, powered: false, lessonActive: false };
    expect(update(base)).toBe(false);
    expect(update({ ...base, open: false })).toBe(true);
    expect(update({ ...base, powered: true })).toBe(true);
    expect(update({ ...base, lessonActive: true })).toBe(true);
  });
});
