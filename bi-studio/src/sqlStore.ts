import { create } from 'zustand';
import type { SqlSession } from './engine/sql';

/** The SQL source currently open in the "From SQL" dialog (the database lives in memory, in this tab). */
interface SqlState {
  session: SqlSession | null;
  open: (s: SqlSession) => void;
  close: () => void;
}
export const useSql = create<SqlState>((set, get) => ({
  session: null,
  open: (session) => {
    get().session?.close();
    set({ session });
  },
  close: () => {
    get().session?.close();
    set({ session: null });
  },
}));
