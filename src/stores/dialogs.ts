import { signal } from "nsh";
import type { Connection } from "../lib/types";
import type { Location } from "./transfers";

export type DialogState =
  | { kind: "connection"; connection: Connection | null }
  | { kind: "copy"; from: Location; keys: string[]; move: boolean }
  | { kind: "delete"; names: string[]; onConfirm: () => void }
  /** With `keys`, their links are copied once the address is saved. */
  | { kind: "publicAddress"; place: Location; keys: string[] }
  | { kind: "preview"; object: Location }
  | { kind: "info"; object: Location; edit: boolean }
  | { kind: "goToPath" }
  | { kind: "quickSwitch" }
  | { kind: "newBucket"; connectionId: string }
  | { kind: "batchHeaders"; place: Location; keys: string[] }
  | { kind: "multipartUploads"; connectionId: string; bucket: string };

const current = signal<DialogState | null>(null);
export const dialog = () => current();
export const openDialog = (next: DialogState) => current.set(next);
/** Closes `own` only while it is the one open: work that ends late must not close the next dialog. */
export function closeDialog(own = current()) {
  if (current() === own) current.set(null);
}
