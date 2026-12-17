import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { buildSampleDataset, buildSampleReport } from '../engine/sample';
import { buildShare } from '../engine/share';

const ds = buildSampleDataset();
const mine = buildSampleReport();
const shared = (data: 'full' | 'summary', allowCopy = false) =>
  buildShare(mine, ds, { label: 'Board', pageIds: [mine.pages[0].id], data, onlyUsedColumns: true, allowCopy });

function reset() {
  useStore.setState({ ds, report: mine, past: [], future: [], pageId: mine.pages[0].id, readMode: false, view: 'report', viewing: null, ready: true, selectedId: null, cross: null });
}

describe('opening a shared report', () => {
  it('is read-only, and leaving puts the person’s own work back exactly', () => {
    reset();
    const s = useStore.getState();
    s.openShared(shared('full'));
    const v = useStore.getState();
    expect(v.viewing?.label).toBe('Board');
    expect(v.readMode).toBe(true);
    expect(v.report.pages).toHaveLength(1);
    s.exitViewer();
    const back = useStore.getState();
    expect(back.viewing).toBeNull();
    expect(back.report).toBe(mine);
    expect(back.ds).toBe(ds);
    expect(back.readMode).toBe(false);
  });

  it('refuses every edit while open', () => {
    reset();
    useStore.getState().openShared(shared('full'));
    const before = useStore.getState().report;
    const s = useStore.getState();
    s.renameReport('hacked');
    s.addVisual('card');
    s.addPage();
    s.setTheme('mono');
    s.deleteMeasure(before.measures[0]?.id ?? 'x');
    expect(useStore.getState().report).toBe(before);
    s.setUi({ readMode: false });
    expect(useStore.getState().readMode).toBe(true);
    s.setUi({ view: 'data' });
    expect(useStore.getState().view).toBe('report');
    s.exitViewer();
  });

  it('keeps the original aside when a second file is opened on top of the first', () => {
    reset();
    const s = useStore.getState();
    s.openShared(shared('full'));
    s.openShared(shared('summary'));
    expect(useStore.getState().viewing?.mode).toBe('summary');
    s.exitViewer();
    expect(useStore.getState().report).toBe(mine);
  });

  it('a summary carries frozen results, and no rows', () => {
    reset();
    useStore.getState().openShared(shared('summary'));
    const v = useStore.getState();
    expect(v.ds.rows).toHaveLength(0);
    expect(Object.keys(v.viewing!.snapshot!).length).toBeGreaterThan(3);
    useStore.getState().exitViewer();
  });

  it('“make my own copy” works only when the sender allowed it', () => {
    reset();
    useStore.getState().openShared(shared('full', false));
    useStore.getState().makeCopy();
    expect(useStore.getState().viewing).not.toBeNull();
    useStore.getState().exitViewer();

    useStore.getState().openShared(shared('full', true));
    useStore.getState().makeCopy();
    const s = useStore.getState();
    expect(s.viewing).toBeNull();
    expect(s.readMode).toBe(false);
    expect(s.report.name).toMatch(/\(copy\)$/);
    expect(s.report.id).not.toBe(mine.id);
    s.renameReport('mine now');
    expect(useStore.getState().report.name).toBe('mine now');
  });
});
