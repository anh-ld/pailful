import { expect, test } from "nsh/test";
import { closeDialog, dialog, openDialog, type DialogState } from "./dialogs";

test("a dialog that ends late does not close the next one", () => {
  const [first, second]: DialogState[] = [
    { kind: "connection", connection: null },
    { kind: "delete", names: [], onConfirm: () => {} },
  ];
  openDialog(first!);
  openDialog(second!);
  closeDialog(first);
  expect(dialog()).toBe(second);
  closeDialog();
  expect(dialog()).toBe(null);
});
