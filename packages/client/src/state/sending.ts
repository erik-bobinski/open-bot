import { create } from "zustand";

// A send stays locked while its chat is closed and reopened.
export const useSending = create<ReadonlySet<string>>(() => new Set());
