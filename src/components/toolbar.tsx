import { Text, View, type InputRef } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import { baseName } from "../lib/paths";
import * as browser from "../stores/browser";
import * as commands from "../stores/commands";
import { isReadOnly } from "../stores/connections";
import { openDialog } from "../stores/dialogs";
import { inspectorOpen, setInspectorOpen } from "../stores/layout";
import { IconButton } from "../ui/button";
import { TextField } from "../ui/field";
import { Glass } from "../ui/glass";
import { Spinner } from "../ui/status";
import { Icon } from "../ui/icon";
import { SystemIcon } from "../ui/system-icon";

let filterField: InputRef | undefined;
export const focusFilter = () => filterField?.focus();

const showUpload = () =>
  void Menu.popup([
    { label: "Upload Files…", symbol: "doc.badge.plus", onSelect: () => void commands.uploadFiles() },
    { label: "Upload Folder…", symbol: "folder.badge.plus", onSelect: () => void commands.uploadFolder() },
  ]);

/** What of the items can be copied as text. */
export function copyActions(keys: string[]): (MenuItem | false)[] {
  const place = browser.place();
  const files = !!place && !keys.some((key) => key.endsWith("/"));
  return [
    files && { label: "Copy Link", symbol: "link", onSelect: () => void commands.copyLinks(place, keys) },
    files && {
      label: "Copy Link With Expiry",
      symbol: "clock",
      submenu: [
        { label: "15 Minutes", onSelect: () => void commands.copyLinks(place, keys, 900) },
        { label: "1 Hour", onSelect: () => void commands.copyLinks(place, keys, 3600) },
        { label: "24 Hours", onSelect: () => void commands.copyLinks(place, keys, 86_400) },
        { label: "7 Days", onSelect: () => void commands.copyLinks(place, keys, 604_800) },
      ],
    },
    files && { label: "Copy Public URL", symbol: "globe", onSelect: () => void commands.copyPublicUrls(place, keys) },
    !!place && { label: "Copy s3:// URI", symbol: "externaldrive", onSelect: () => void commands.copyS3Uris(place.bucket, keys) },
    { label: "Copy Path", symbol: "text.quote", onSelect: () => void commands.copyPaths(keys) },
  ];
}

/** What can be done with the keys, for the toolbar's menu and a row's own menu. */
export function itemActions(keys: string[]): (MenuItem | false)[] {
  const [key] = keys;
  const file = keys.length === 1 && !key!.endsWith("/");
  const folder = keys.length === 1 && key!.endsWith("/");
  const folders = keys.filter((other) => other.endsWith("/"));
  const canChange = !isReadOnly(browser.connectionId());
  return [
    folder && { label: "Open", symbol: "folder", onSelect: () => browser.openPrefix(key!) },
    folders.length > 0 && { label: folders.length > 1 ? "Folder Sizes" : "Folder Size", symbol: "sum", onSelect: () => folders.forEach((folder) => void browser.measureFolder(folder)) },
    file && { label: "Preview", symbol: "eye", onSelect: () => commands.preview(key!) },
    { label: "Download…", symbol: "square.and.arrow.down", onSelect: () => void commands.download(keys) },
    { type: "separator" },
    { label: "Copy to…", symbol: "doc.on.doc", onSelect: () => commands.copyTo(keys, false) },
    canChange && { label: "Move to…", symbol: "folder", onSelect: () => commands.copyTo(keys, true) },
    canChange && keys.length === 1 && { label: "Rename", symbol: "pencil", onSelect: () => browser.setRenaming(key!) },
    { type: "separator" },
    ...copyActions(keys),
    file && { type: "separator" },
    file && { label: "Get Info", symbol: "info.circle", onSelect: () => commands.info(key!) },
    canChange && file && { label: "Edit Headers…", symbol: "slider.horizontal.3", onSelect: () => commands.info(key!, true) },
    canChange && keys.length > 1 && !keys.some((other) => other.endsWith("/")) && {
      label: "Edit Headers…",
      symbol: "slider.horizontal.3",
      onSelect: () => openDialog({ kind: "batchHeaders", place: browser.place()!, keys }),
    },
    canChange && { type: "separator" },
    canChange && { label: "Delete…", symbol: "trash", destructive: true, onSelect: () => void commands.remove(keys) },
  ];
}

/** The menu of the toolbar's button, and of the empty part of the list. */
export const showActions = (at?: { x: number; y: number }, keys = [...browser.selection()]) => {
  const place = browser.place();
  const canChange = !isReadOnly(browser.connectionId());
  void Menu.popup([
    canChange && { label: "New Folder", symbol: "folder.badge.plus", onSelect: () => void commands.newFolder() },
    canChange && { label: "Upload Files…", symbol: "doc.badge.plus", onSelect: () => void commands.uploadFiles() },
    canChange && { label: "Upload Folder…", symbol: "arrow.up.folder", onSelect: () => void commands.uploadFolder() },
    place && { label: "Public Address…", symbol: "globe", onSelect: () => openDialog({ kind: "publicAddress", place, keys: [] }) },
    place && canChange && { label: "Incomplete Uploads…", symbol: "tray.full", onSelect: () => openDialog({ kind: "multipartUploads", connectionId: place.connectionId, bucket: place.bucket }) },
    ...(keys.length ? [{ type: "separator" } as const, ...itemActions(keys)] : []),
  ], at);
};

export function Toolbar() {
  const locked = () => isReadOnly(browser.connectionId());
  return (
    <View class="h-13 flex-row items-center gap-2.5 px-3" desktop={{ windowDrag: true }}>
      <Glass class="h-9 flex-row items-center px-0.5">
        <IconButton icon="back" label="Back (⌘[)" disabled={!browser.canGoBack()} onPress={browser.goBack} />
        <View class="h-5 w-px bg-border" />
        <IconButton icon="forward" label="Forward (⌘])" disabled={!browser.canGoForward()} onPress={browser.goForward} />
      </Glass>
      <View class="pl-1"><If when={browser.prefix()} else={<Icon name="bucket" tone="primary" />}><SystemIcon name="folder" /></If></View>
      <Text class="-ml-1 shrink truncate text-base font-semibold text-foreground">{baseName(browser.prefix()) || browser.bucket() || ""}</Text>
      <If when={locked()}><Text class="shrink-0 text-xs text-muted-foreground">Read-only</Text></If>
      <View class="min-w-2 flex-1" />
      <Glass class="h-9 flex-row items-center px-0.5">
        <IconButton icon="newFolder" label="New folder (⇧⌘N)" disabled={locked()} onPress={() => void commands.newFolder()} />
        <IconButton icon="upload" label="Upload" disabled={locked()} onPress={showUpload} />
        <If when={browser.isRefreshing()} else={<IconButton icon="refresh" label="Refresh (⌘R)" onPress={browser.refresh} />}>
          <View class="h-8 w-9 items-center justify-center"><Spinner /></View>
        </If>
        <IconButton icon="more" label="Actions" onPress={() => showActions()} />
      </Glass>
      <Glass class="h-9 w-48 min-w-24 shrink justify-center px-1">
        <TextField bare label="Filter" icon="search" placeholder="Filter" value={browser.filter()} onChange={browser.setFilter} ref={(field) => (filterField = field)} />
      </Glass>
      <Glass class="h-9 flex-row items-center px-0.5">
        <IconButton icon="panel" label={`${inspectorOpen() ? "Hide" : "Show"} preview (⇧⌘P)`} expanded={inspectorOpen()} onPress={() => setInspectorOpen(!inspectorOpen())} />
      </Glass>
    </View>
  );
}
