import { create } from 'zustand';

/** What the person picked. 'system' (nothing saved yet) follows the device setting. */
export type Appearance = 'system' | 'light' | 'dark';
export type Resolved = 'light' | 'dark';

export const APPEARANCE_KEY = 'bi-studio:appearance:v1';

export function readAppearance(): Appearance {
  try {
    const v = localStorage.getItem(APPEARANCE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function systemPrefersDark(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function resolveAppearance(a: Appearance, systemDark: boolean): Resolved {
  return a === 'system' ? (systemDark ? 'dark' : 'light') : a;
}

/** The mode a click on the toggle switches to. */
export function oppositeOf(r: Resolved): Resolved {
  return r === 'dark' ? 'light' : 'dark';
}

function apply(r: Resolved) {
  document.documentElement.dataset.theme = r;
}

type State = { appearance: Appearance; resolved: Resolved; set: (a: Resolved) => void };

export const useAppearance = create<State>((set) => {
  const a = readAppearance();
  return {
    appearance: a,
    resolved: resolveAppearance(a, systemPrefersDark()),
    set: (r) => {
      try {
        localStorage.setItem(APPEARANCE_KEY, r);
      } catch {
        /* private mode: the choice just lasts until the page closes */
      }
      apply(r);
      set({ appearance: r, resolved: r });
    },
  };
});

/** Call once at start-up: paint the saved mode and follow the device setting while nothing is saved. */
export function startAppearance() {
  const sync = () => {
    const { appearance } = useAppearance.getState();
    const resolved = resolveAppearance(appearance, systemPrefersDark());
    apply(resolved);
    useAppearance.setState({ resolved });
  };
  sync();
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync);
  } catch {
    /* very old browsers: no live updates */
  }
}
