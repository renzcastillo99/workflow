import { describe, expect, it } from 'vitest';
import { oppositeOf, resolveAppearance } from '../appearance';

describe('appearance', () => {
  it('follows the device setting until the person chooses', () => {
    expect(resolveAppearance('system', true)).toBe('dark');
    expect(resolveAppearance('system', false)).toBe('light');
  });
  it('a saved choice beats the device setting', () => {
    expect(resolveAppearance('light', true)).toBe('light');
    expect(resolveAppearance('dark', false)).toBe('dark');
  });
  it('the toggle flips to the other look', () => {
    expect(oppositeOf('dark')).toBe('light');
    expect(oppositeOf('light')).toBe('dark');
  });
});
