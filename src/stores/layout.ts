import { LayoutAnimation, reduceMotion, signal, Storage } from "nsh";

const DEFAULTS = {
  sidebar: 220,
  inspector: 260,
  inspectorOpen: false,
  columns: { name: 320, modified: 170, size: 80, type: 160, storage: 120 } as Record<string, number>,
};
const layout = signal(DEFAULTS);
let saving: number | undefined;

const focused = signal(true);
/** Whether the main window has the keyboard: a selection is gray without it. */
export const windowFocused = () => focused();
export const setWindowFocused = (value: boolean) => focused.set(value);

const inspecting = signal(false);
export const inspectorOpen = () => inspecting();
const SLIDE = 240;
const sliding = signal(false);
/** Its content stays until the panel has slid away. */
export const inspectorShown = () => inspecting() || sliding();
let slid: number | undefined;
export function setInspectorOpen(open: boolean) {
  if (open === inspecting()) return;
  clearTimeout(slid);
  if (!reduceMotion()) {
    LayoutAnimation.configureNext({ duration: SLIDE, update: { type: "bezier", bezier: [0.25, 1, 0.5, 1] } });
    sliding.set(true);
    slid = setTimeout(() => sliding.set(false), SLIDE);
  }
  inspecting.set(open);
  change({ ...layout(), inspectorOpen: open });
}

export const sidebarWidth = () => layout().sidebar;
export const inspectorWidth = () => layout().inspector;
export const columnWidth = (key: string) => layout().columns[key]!;

function change(next: typeof DEFAULTS) {
  layout.set(next);
  // A drag reports every step.
  clearTimeout(saving);
  saving = setTimeout(() => void Storage.setItem("layout", JSON.stringify(layout())), 300);
}
export const setSidebarWidth = (sidebar: number) => change({ ...layout(), sidebar });
export const setInspectorWidth = (inspector: number) => change({ ...layout(), inspector });
export const setColumnWidth = (key: string, width: number) => change({ ...layout(), columns: { ...layout().columns, [key]: width } });

export async function restoreLayout() {
  try {
    const saved = JSON.parse((await Storage.getItem("layout")) ?? "{}") as Partial<typeof DEFAULTS>;
    layout.set({ ...DEFAULTS, ...saved, columns: { ...DEFAULTS.columns, ...saved.columns } });
    inspecting.set(!!layout().inspectorOpen);
  } catch {
    // A damaged entry only costs the saved widths.
  }
}
