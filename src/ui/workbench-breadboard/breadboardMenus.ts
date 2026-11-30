// The Circuit workbench's menus while the breadboard tab is in front, and the Breadboard menu.

import type { Menu, MenuEntry } from '../menu/menuModel';

export const SCHEMATIC_BEHIND = 'Bring the schematic to the front to use this';

/** Items that keep working on the breadboard, rerouted to it. */
export interface BreadboardCommands {
  undo: () => void;
  redo: () => void;
  delete: () => void;
  canUndo: boolean;
  canRedo: boolean;
  canDelete: boolean;
}

const REROUTED: Record<string, keyof BreadboardCommands> = {
  undo: 'undo',
  redo: 'redo',
  delete: 'delete',
};
const ENABLED: Record<string, keyof BreadboardCommands> = {
  undo: 'canUndo',
  redo: 'canRedo',
  delete: 'canDelete',
};

/** Breadboard menu items and File > New breadboard stay; schematic items grey out. */
export function menusWhileBreadboardFront(menus: readonly Menu[], bb: BreadboardCommands): Menu[] {
  return menus.map((menu) => {
    if (menu.id === 'breadboard') return menu;
    return {
      ...menu,
      items: menu.items.map((entry): MenuEntry => {
        if ('separator' in entry) return entry;
        if (menu.id === 'file' && entry.id === 'newBreadboard') return entry;
        const route = menu.id === 'edit' ? REROUTED[entry.id] : undefined;
        if (route && 'run' in entry) {
          const run = bb[route] as () => void;
          return { ...entry, run, disabled: !bb[ENABLED[entry.id]!] };
        }
        return { ...entry, disabled: true, ...('run' in entry ? { title: SCHEMATIC_BEHIND } : {}) };
      }),
    };
  });
}

export interface BreadboardMenuState {
  open: boolean;
  front: boolean;
  powered: boolean;
  /** A lesson plays or is being edited: the breadboard tab stands aside. */
  lessonActive: boolean;
}

export interface BreadboardMenuActions {
  update: () => void;
  show: (front: boolean) => void;
  close: () => void;
}

export function breadboardMenu(s: BreadboardMenuState, run: BreadboardMenuActions): Menu {
  const none = !s.open ? { title: 'Make one with File > New breadboard from this schematic' } : {};
  return {
    id: 'breadboard',
    items: [
      {
        id: 'update',
        label: 'Update from schematic',
        disabled: !s.open || s.powered || s.lessonActive,
        ...none,
        ...(s.open && s.powered ? { title: 'Turn the breadboard power off first' } : {}),
        run: run.update,
      },
      { separator: true },
      {
        id: 'show',
        label: s.front ? 'Show the schematic' : 'Show the breadboard',
        disabled: !s.open || s.lessonActive,
        ...none,
        run: () => run.show(!s.front),
      },
      {
        id: 'close',
        label: 'Close the breadboard',
        disabled: !s.open,
        run: run.close,
      },
    ],
  };
}
