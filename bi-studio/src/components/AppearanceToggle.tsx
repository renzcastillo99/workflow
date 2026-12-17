import { Moon, Sun } from 'lucide-react';
import { oppositeOf, useAppearance } from '../appearance';

/** One click between the light and dark look. The choice is remembered on this device. */
export function AppearanceToggle({ className = '' }: { className?: string }) {
  const resolved = useAppearance((s) => s.resolved);
  const set = useAppearance((s) => s.set);
  const next = oppositeOf(resolved);
  return (
    <button
      className={className}
      onClick={() => set(next)}
      aria-label={next === 'dark' ? 'Switch to dark mode' : 'Switch to light mode'}
      title={next === 'dark' ? 'Dark mode' : 'Light mode'}
    >
      {resolved === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
    </button>
  );
}
