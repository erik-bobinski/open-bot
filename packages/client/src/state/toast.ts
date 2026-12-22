import { create } from "zustand";

/** One transient message at a time (errors from actions that have no inline place to show). */
export const useToast = create<{ readonly text: string | null; readonly id: number }>(() => ({
  text: null,
  id: 0,
}));

let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, ms = 4500): void {
  clearTimeout(timer);
  useToast.setState((s) => ({ text, id: s.id + 1 }));
  timer = setTimeout(() => useToast.setState({ text: null }), ms);
}

export const dismissToast = (): void => {
  clearTimeout(timer);
  useToast.setState({ text: null });
};
