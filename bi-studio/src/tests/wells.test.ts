import { describe, expect, it } from 'vitest';
import { autoPlace, changeType, dropOnWell, refUsed, removeRef } from '../engine/wells';
import { newVisual } from '../engine/sample';
import type { Column } from '../types';

const cols = new Map<string, Column>(
  [
    { name: 'Region', type: 'text' },
    { name: 'Channel', type: 'text' },
    { name: 'Date', type: 'date' },
    { name: 'Revenue', type: 'number' },
    { name: 'Cost', type: 'number' },
  ].map((c) => [c.name, c as Column]),
);
const R = { kind: 'col', name: 'Region' } as const;
const REV = { kind: 'col', name: 'Revenue' } as const;

describe('autoPlace (ticking a field)', () => {
  it('text goes to the axis, then the legend; numbers sum into values', () => {
    let v = newVisual('column');
    v = autoPlace(v, R, cols)!;
    expect(v.dims.axis?.[0].field).toBe('Region');
    v = autoPlace(v, { kind: 'col', name: 'Channel' }, cols)!;
    expect(v.dims.legend?.[0].field).toBe('Channel');
    v = autoPlace(v, REV, cols)!;
    expect(v.vals.values?.[0]).toMatchObject({ field: 'Revenue', fn: 'sum' });
    expect(autoPlace(v, { kind: 'col', name: 'Date' }, cols)).toBeNull(); // no free dimension slot
  });
  it('a date on a chart axis defaults to month; in a table to day; slicer to year', () => {
    const D = { kind: 'col', name: 'Date' } as const;
    expect(autoPlace(newVisual('line'), D, cols)!.dims.axis[0].grain).toBe('month');
    expect(autoPlace(newVisual('table'), D, cols)!.dims.dims[0].grain).toBe('day');
    expect(autoPlace(newVisual('slicer'), D, cols)!.dims.axis[0].grain).toBe('year');
  });
  it('a card takes one value and replaces it; text becomes a count', () => {
    let v = autoPlace(newVisual('card'), REV, cols)!;
    v = autoPlace(v, { kind: 'col', name: 'Cost' }, cols)!;
    expect(v.vals.values).toHaveLength(1);
    expect(v.vals.values[0].field).toBe('Cost');
    expect(autoPlace(newVisual('card'), R, cols)!.vals.values[0].fn).toBe('count');
  });
  it('scatter fills X, Y then Size with numbers', () => {
    let v = newVisual('scatter');
    v = autoPlace(v, REV, cols)!;
    v = autoPlace(v, { kind: 'col', name: 'Cost' }, cols)!;
    expect(v.vals.x[0].field).toBe('Revenue');
    expect(v.vals.y[0].field).toBe('Cost');
  });
  it('measures only go into value wells', () => {
    const v = newVisual('table');
    expect(dropOnWell(v, 'dims', { kind: 'measure', id: 'm' }, cols)).toBeNull();
    expect(dropOnWell(v, 'values', { kind: 'measure', id: 'm' }, cols)!.vals.values[0].measure).toBe('m');
  });
});

describe('wells helpers', () => {
  it('dropping into a full single-slot well replaces the item', () => {
    let v = dropOnWell(newVisual('column'), 'axis', R, cols)!;
    v = dropOnWell(v, 'axis', { kind: 'col', name: 'Channel' }, cols)!;
    expect(v.dims.axis.map((d) => d.field)).toEqual(['Channel']);
  });
  it('removeRef / refUsed', () => {
    let v = autoPlace(newVisual('table'), R, cols)!;
    v = autoPlace(v, REV, cols)!;
    expect(refUsed(v, R)).toBe(true);
    v = removeRef(v, R);
    expect(refUsed(v, R)).toBe(false);
    expect(refUsed(v, REV)).toBe(true);
  });
  it('changing type keeps fields and drops what cannot fit', () => {
    let v = autoPlace(newVisual('column'), R, cols)!;
    v = autoPlace(v, { kind: 'col', name: 'Channel' }, cols)!; // legend
    v = autoPlace(v, REV, cols)!;
    const pie = changeType(v, 'pie');
    expect(pie.dims.axis[0].field).toBe('Region');
    expect(pie.vals.values[0].field).toBe('Revenue');
    const card = changeType(v, 'card');
    expect(card.vals.values[0].field).toBe('Revenue');
    expect(Object.values(card.dims).flat()).toHaveLength(0);
  });
});
