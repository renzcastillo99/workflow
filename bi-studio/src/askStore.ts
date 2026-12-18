import { create } from 'zustand';
import type { Answer } from './engine/ask/answer';
import type { Dataset } from './types';

export interface ChatMessage {
  id: string;
  role: 'user' | 'bot';
  text?: string;
  answer?: Answer;
  /** The chart of this answer has been placed on the dashboard. */
  added?: boolean;
}

interface AskState {
  open: boolean;
  messages: ChatMessage[];
  /** The dataset the conversation is about; a new dataset starts a new conversation. */
  forDs: Dataset | null;
  setOpen: (open: boolean) => void;
  push: (...m: ChatMessage[]) => void;
  markAdded: (id: string) => void;
  reset: (ds: Dataset | null) => void;
}

/** Chat history lives in memory only: nothing is saved, uploaded or sent anywhere. */
export const useAsk = create<AskState>((set) => ({
  open: false,
  messages: [],
  forDs: null,
  setOpen: (open) => set({ open }),
  push: (...m) => set((s) => ({ messages: [...s.messages, ...m] })),
  markAdded: (id) => set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, added: true } : m)) })),
  reset: (ds) => set({ messages: [], forDs: ds }),
}));
