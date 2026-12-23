import { signal } from "nsh";

export interface ToastItem {
  id: number;
  tone: "success" | "error" | "info";
  text: string;
}

const items = signal<ToastItem[]>([]);
let nextId = 1;

export const toasts = () => items();
export const dismissToast = (id: number) => items.update((list) => list.filter((item) => item.id !== id));

function show(tone: ToastItem["tone"], text: string) {
  const id = nextId++;
  items.update((list) => [...list.slice(-2), { id, tone, text }]);
  // Errors stay long enough to read and act on.
  setTimeout(() => dismissToast(id), tone === "error" ? 8000 : 3500);
}

export const toast = {
  success: (text: string) => show("success", text),
  error: (text: string) => show("error", text),
  info: (text: string) => show("info", text),
};
