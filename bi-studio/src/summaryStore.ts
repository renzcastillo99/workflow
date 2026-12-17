import { create } from 'zustand';

/** The big file currently open in the "Summarise a big file" dialog. */
interface SummaryState {
  file: File | null;
  /** Why the dialog opened by itself (too big to load row by row), shown at the top. */
  reason: string | null;
  open: (file: File, reason?: string) => void;
  close: () => void;
}
export const useSummary = create<SummaryState>((set) => ({
  file: null,
  reason: null,
  open: (file, reason) => set({ file, reason: reason ?? null }),
  close: () => set({ file: null, reason: null }),
}));
