import { openUrl } from "nsh";
import { Application, Menu, Window } from "nsh/desktop";
import { promptForUpdate } from "nsh/updater";
import * as browser from "../stores/browser";
import * as commands from "../stores/commands";
import { connections, isReadOnly } from "../stores/connections";
import { dialog, openDialog } from "../stores/dialogs";
import { inspectorOpen, setInspectorOpen } from "../stores/layout";
import { toast } from "../stores/toasts";
import { isBusy } from "../stores/transfers";
import { focusFilter } from "./toolbar";

const REPOSITORY = "https://github.com/anh-ld/pailful";
const visit = (url: string) => void openUrl(url).catch((error) => toast.error(`Couldn't open the browser: ${error}`));

/** The menu bar. Call it in an effect: it follows what is open and selected. */
export function setMenuBar() {
  const free = !dialog();
  const inBucket = free && !!browser.bucket();
  const canChange = inBucket && !isReadOnly(browser.connectionId());
  Menu.setApplicationMenu([
    {
      label: "Pailful",
      submenu: [
        { role: "about" },
        { label: "Check for Updates…", onSelect: () => void promptForUpdate() },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "New Connection…", shortcut: "mod+n", disabled: !free, onSelect: () => openDialog({ kind: "connection", connection: null }) },
        { label: "New Folder", shortcut: "mod+shift+n", disabled: !canChange, onSelect: () => void commands.newFolder() },
        { type: "separator" },
        { label: "Upload Files…", shortcut: "mod+u", disabled: !canChange, onSelect: () => void commands.uploadFiles() },
        { label: "Upload Folder…", disabled: !canChange, onSelect: () => void commands.uploadFolder() },
        { type: "separator" },
        { label: "Get Info", shortcut: "mod+i", disabled: !inBucket || !browser.oneFileSelected(), onSelect: () => commands.info([...browser.selection()][0]!) },
        { label: "Quick Switch…", shortcut: "mod+k", disabled: !free || !connections().length, onSelect: () => openDialog({ kind: "quickSwitch" }) },
        { label: "Go to Path…", shortcut: "mod+shift+g", disabled: !inBucket, onSelect: () => openDialog({ kind: "goToPath" }) },
        { label: "Refresh", shortcut: "mod+r", disabled: !free, onSelect: browser.refresh },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { label: "Copy Path", shortcut: "alt+mod+c", disabled: !inBucket || !browser.selection().size, onSelect: () => void commands.copyPaths([...browser.selection()]) },
        // In the file list, ⌘A selects every item.
        { role: "selectAll" },
        { type: "separator" },
        { label: "Find…", shortcut: "mod+f", disabled: !inBucket, onSelect: focusFilter },
      ],
    },
    { label: "View", submenu: [{ label: inspectorOpen() ? "Hide Preview" : "Show Preview", shortcut: "mod+shift+p", disabled: !inBucket, onSelect: () => setInspectorOpen(!inspectorOpen()) }, { type: "separator" }, { role: "toggleFullScreen" }] },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    {
      label: "Help",
      submenu: [
        { label: "Documentation", onSelect: () => visit(`${REPOSITORY}#readme`) },
        { label: "GitHub Repository", onSelect: () => visit(REPOSITORY) },
        { label: "Report an Issue", onSelect: () => visit(`${REPOSITORY}/issues/new`) },
      ],
    },
  ]);
}

/** The close button only hides the window, so transfers go on; a click on the Dock icon brings it back. */
export function keepRunningInDock() {
  Application.on("reopen", showWindow);
}

function showWindow() {
  const window = Window.get("main");
  window?.show();
  window?.focus();
}

/** Asks before quitting stops a transfer. */
export function guardQuit() {
  Application.on("quitRequest", async () => {
    if (!isBusy()) return Application.quit();
    // The question needs a window, and the close button may have hidden it.
    showWindow();
    const quit = await commands
      .confirm("Quit Pailful?", "Transfers are still running. If you quit now, they stop and you'll have to start them again.", "Quit")
      .catch(() => false);
    if (quit) Application.quit();
    else Application.cancelQuitRequest();
  });
}
