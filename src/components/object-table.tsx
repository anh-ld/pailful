import { effect, keymap, cleanup, signal, Text, untracked, View } from "nsh";
import type { Modifiers, ViewRef } from "nsh";
import { Input, type DataTableRef } from "nsh/base";
import { Menu } from "nsh/desktop";
import { extensionOf, formatSize, fullDate, kindOf, listDate } from "../lib/format";
import { baseName, parentPrefix } from "../lib/paths";
import { previewKind } from "../lib/preview";
import type { Row, SortKey } from "../lib/rows";
import * as browser from "../stores/browser";
import * as commands from "../stores/commands";
import { closeDialog, dialog } from "../stores/dialogs";
import { columnWidth, setColumnWidth, setInspectorOpen, windowFocused } from "../stores/layout";
import { Button, IconButton } from "../ui/button";
import { DataTable, HEADER_HEIGHT, ROW_HEIGHT, TITLES_HEIGHT } from "../ui/data-table";
import { EmptyState, Spinner } from "../ui/status";
import { SystemIcon } from "../ui/system-icon";
import { Tip } from "../ui/tip";
import { itemActions, showActions } from "./toolbar";

const TITLES: Record<SortKey, string> = { name: "Name", modified: "Date Modified", size: "Size", type: "Kind", storage: "Storage Class" };
const STORAGE: Record<string, string> = { STANDARD: "Standard", STANDARD_IA: "Standard-IA", ONEZONE_IA: "One Zone-IA", INTELLIGENT_TIERING: "Intelligent", GLACIER: "Glacier", GLACIER_IR: "Glacier IR", DEEP_ARCHIVE: "Deep Archive" };

const isSelected = (row: Row) => browser.selection().has(row.key);
/** White text goes on the accent color only, which a window in the background doesn't show. */
const isLit = (row: Row) => isSelected(row) && windowFocused();

let pressedRow: string | null = null;
/** Selects as the button goes down, as Finder does; a press of the table comes when it is let go. */
function pressRow(row: Row, { shift, platform, control }: Pick<Modifiers, "shift" | "platform" | "control">) {
  // A control-click opens the menu, which selects for itself.
  if (control) return;
  pressedRow = row.key;
  if (row.kind === "note") browser.clearSelection();
  else if (shift) browser.extendSelection(row.key);
  else if (platform) browser.toggleSelected(row.key);
  else {
    browser.selectOnly(row.key);
    // Not at once: the second press of a double click could land on the preview.
    setTimeout(() => browser.selection().has(row.key) && setInspectorOpen(true), 300);
  }
}

/** Where the name being edited is, in the window. */
const nameAt = signal<{ x: number; y: number; width: number } | null>(null);
let nameSlot: ViewRef | undefined;
async function placeName() {
  const place = browser.renaming() ? await nameSlot?.measure() : null;
  if (place) nameAt.set({ ...place.pagePosition, width: place.bounds.size.width });
}

/** Lies over the row, not in it: the table takes the keyboard at any press inside it, and draws its rows anew as they load. */
function NameEditor(props: { name: string; onEnd: (name: string | null) => void }) {
  let name = props.name;
  return (
    <View class="h-[18px] justify-center rounded border border-primary bg-background px-0.5" onKeyDown={(event) => event.key === "Escape" && props.onEnd(null)}>
      <Input
        autoFocus
        selectTextOnFocus
        accessibilityLabel="New name"
        autoCapitalize="none"
        autoCorrect={false}
        class="text-sm text-foreground"
        defaultValue={name}
        onChange={({ value }) => (name = value)}
        onSubmit={() => props.onEnd(name)}
        onBlur={() => props.onEnd(name)}
      />
    </View>
  );
}

function NameCell(props: { row: Row }) {
  const row = () => props.row;
  const isOpen = () => !!(row() as { open?: boolean }).open;
  const icon = () => {
    const now = row();
    return now.kind === "file" ? previewKind(now.key, browser.contentType(now.file)) : "folder";
  };
  return (
    <View class="flex-1 flex-row items-center gap-[3px] pr-2" style={{ paddingLeft: row().depth * 16 }} onTouchStart={({ modifiers }) => pressRow(row(), modifiers)}>
      <If when={row().kind === "folder"} else={<View class="w-[15px]" />}>
        <View class="w-[15px] items-center" onTouchStart={(event) => event.stopPropagation()}>
          <IconButton
            icon={isOpen() ? "down" : "forward"}
            label={`${isOpen() ? "Collapse" : "Expand"} ${baseName(row().key)}`}
            expanded={isOpen()}
            tone={isLit(row()) ? "onPrimary" : "muted"}
            small
            onPress={() => browser.toggleFolder(row().key)}
          />
        </View>
      </If>
      <If when={row().kind !== "note"} else={<Text class="flex-1 truncate text-xs text-muted-foreground">{(row() as { text?: string }).text ?? ""}</Text>}>
        <SystemIcon name={icon()} />
        <If when={browser.renaming() === row().key} else={<Text class={`flex-1 truncate text-sm ${isLit(row()) ? "text-primary-foreground" : "text-foreground"}`}>{baseName(row().key)}</Text>}>
          <View class="h-[18px] flex-1" ref={(node: ViewRef) => (nameSlot = node)} onLayout={() => void placeName()} />
        </If>
      </If>
    </View>
  );
}

function ValueCell(props: { row: Row; column: string }) {
  const text = () => {
    const { row } = props;
    if (row.kind === "note") return "";
    if (row.kind === "folder") {
      if (props.column === "type") return "Folder";
      const size = props.column === "size" ? browser.folderSize(row.key) : undefined;
      return size === undefined ? "--" : size === "loading" ? "…" : formatSize(size);
    }
    const { file } = row;
    if (props.column === "type") return kindOf(browser.contentType(file) ?? (extensionOf(file.key) || "…"));
    if (props.column === "storage") return STORAGE[file.storageClass ?? "STANDARD"] ?? file.storageClass ?? "";
    if (props.column === "size") return formatSize(file.size);
    return listDate(file.lastModified);
  };
  const canMeasure = () => props.row.kind === "folder" && props.column === "size" && browser.folderSize(props.row.key) === undefined;
  const exact = () => {
    if (props.row.kind !== "file") return undefined;
    if (props.column === "modified") return fullDate(props.row.file.lastModified);
    return props.column === "type" ? (browser.contentType(props.row.file) ?? undefined) : undefined;
  };
  return (
    <View class="flex-1 justify-center px-2" onTouchStart={({ modifiers }) => pressRow(props.row, modifiers)} tooltip={exact() ? <Tip text={exact()!} /> : undefined}>
      <Text
        onPress={canMeasure() ? () => void browser.measureFolder(props.row.key) : undefined}
        accessibilityHint={canMeasure() ? "Calculates the folder's size" : undefined}
        class={`truncate text-sm ${isLit(props.row) ? "text-primary-foreground" : "text-muted-foreground"} ${props.column === "size" ? "text-right" : ""}`}
      >
        {text()}
      </Text>
    </View>
  );
}

export function ObjectTable() {
  const rows = browser.rows;
  const columns = () =>
    (Object.keys(TITLES) as SortKey[]).map((key) => ({
      key,
      title: TITLES[key],
      width: columnWidth(key),
      minWidth: 60,
      sortable: true,
      grow: key === "name" ? 1 : undefined,
      cellClass: "px-0",
    }));
  const rowAt = (index: number | null | undefined) => {
    const row = index === null || index === undefined ? undefined : rows()[index];
    return row?.kind === "note" ? undefined : row;
  };

  // The stripes go on below the last row.
  const height = signal(0);
  const emptyRows = () => Math.ceil((height() - HEADER_HEIGHT) / ROW_HEIGHT) - rows().length;

  let table: DataTableRef | undefined;
  // Rows keep their place on screen while others load, so types follow the visible range.
  let visible = { start: 0, end: 40 };
  effect(() => {
    rows();
    browser.requestTypes(visible.start, visible.end);
  });

  const whenFree = (action: () => void) => () => {
    if (!dialog()) action();
  };
  const selected = () => [...browser.selection()];
  const andShow = (action: () => void) =>
    whenFree(() => {
      action();
      const row = browser.leadRow();
      if (row >= 0) table?.scrollToRow(row, false);
    });
  const onlySelected = (action: (key: string) => void) =>
    whenFree(() => {
      const [key, ...others] = selected();
      if (key && !others.length) action(key);
    });
  effect(() => {
    // A new folder can be out of view when its name is edited.
    if (browser.renaming()) untracked(() => table?.scrollToRow(browser.leadRow(), false));
  });
  let frame: ViewRef | undefined;
  const origin = signal({ x: 0, y: 0 });
  const measureFrame = async () => {
    const place = await frame?.measure();
    if (place) origin.set(place.pagePosition);
  };
  const endRenaming = (key: string, name: string | null) => {
    if (browser.renaming() !== key) return;
    browser.setRenaming(null);
    nameAt.set(null);
    if (name !== null) void commands.rename(key, name);
  };
  const rowClasses = () => {
    const now = browser.selection();
    const has = (row: Row | undefined) => !!row && now.has(row.key);
    // Neighbors join into one shape.
    return rows().map((row, index, all) =>
      has(row) ? `${windowFocused() ? "bg-highlight" : "bg-selection-idle"} ${has(all[index - 1]) ? "rounded-t-none" : ""} ${has(all[index + 1]) ? "rounded-b-none" : ""}` : "",
    );
  };
  effect(() => {
    // Select all and delete, meant for a name, must never reach the files.
    if (browser.renaming()) return;
    const unbind = keymap.bind(
      {
        backspace: whenFree(() => void commands.remove(selected())),
        delete: whenFree(() => void commands.remove(selected())),
        "mod+a": whenFree(browser.selectAll),
        "mod+backspace": whenFree(() => void commands.remove(selected())),
        enter: onlySelected(commands.startRenaming),
        "mod+down": onlySelected(commands.open),
        "mod+o": onlySelected(commands.open),
        "mod+up": whenFree(() => browser.prefix() && browser.openPrefix(parentPrefix(browser.prefix()))),
        space: () => {
          if (dialog()?.kind === "preview") closeDialog();
          else onlySelected((key) => !key.endsWith("/") && commands.preview(key))();
        },
        escape: whenFree(browser.clearSelection),
        left: andShow(() => browser.unfold(false)),
        right: whenFree(() => browser.unfold(true)),
        ...Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz0123456789"].map((character) => [character, andShow(() => browser.typeToSelect(character))])),
      },
      { when: "notEditing" },
    );
    const unbindHeld = keymap.bind(
      {
        up: andShow(() => browser.selectNext(-1)),
        down: andShow(() => browser.selectNext(1)),
        "shift+up": andShow(() => browser.selectNext(-1, true)),
        "shift+down": andShow(() => browser.selectNext(1, true)),
      },
      { when: "notEditing", repeat: true },
    );
    cleanup(unbind);
    cleanup(unbindHeld);
  });
  keymap.bind({ "mod+[": whenFree(browser.goBack), "mod+]": whenFree(browser.goForward) });

  const failure = () => {
    const level = browser.level();
    return level?.state === "failed" ? level.error : null;
  };
  const emptyView = () => (
    <If
      when={failure()}
      else={
        <If when={browser.level()?.state === "ready"} else={<View class="flex-1 items-center justify-center"><Spinner /></View>}>
          <EmptyState
            title={browser.filter() ? "No matches" : "This folder is empty"}
            description={browser.filter() ? "Try a different filter." : "Upload files, drag them here, or create a folder."}
          />
        </If>
      }
    >
      {(message) => (
        <EmptyState title="Couldn't load this folder" description={message()}>
          <Button label="Try Again" variant="primary" onPress={browser.refresh} />
        </EmptyState>
      )}
    </If>
  );

  return (
    <If when={rows().length} else={emptyView()}>
      <View class="flex-1 px-2.5" ref={(node: ViewRef) => (frame = node)} onLayout={({ bounds }) => {
        height.set(bounds.size.height);
        void measureFrame().then(placeName);
      }} onWheel={() => browser.renaming() && table?.focus()}>
        <View class="absolute right-0 left-0 h-px bg-border" style={{ top: TITLES_HEIGHT }} />
        <DataTable
          ref={(node: DataTableRef) => (table = node)}
          testID="objects"
          accessibilityLabel="Objects"
          columns={columns()}
          data={rows()}
          rowClasses={rowClasses()}
          rowSelectable={false}
          sort={browser.sort()}
          onSortChange={({ sort }) => browser.sortBy((sort?.key as SortKey | undefined) ?? browser.sort().key)}
          onColumnPress={({ column }) => {
            const key = columns()[column]?.key;
            if (key && key in TITLES) browser.sortBy(key as SortKey);
          }}
          onColumnResize={({ key, width }) => setColumnWidth(key, width)}
          onVisibleRowsChange={({ range }) => {
            visible = range;
            void placeName();
            browser.requestTypes(range.start, range.end);
          }}
          // A pressed table takes the keyboard, which the shortcuts here need.
          onRowPress={(event) => {
            const row = rows()[event.row];
            table?.blur();
            // VoiceOver presses without a button going down.
            if (row && row.key !== pressedRow) pressRow(row, event);
            pressedRow = null;
          }}
          onDoublePress={({ target }) => {
            const row = rowAt(target.row);
            if (row) commands.open(row.key);
          }}
          onContextMenu={(event) => {
            const row = rowAt(event.row);
            if (!row) return;
            // As in Finder: the menu acts on the selection when it opens on part of it, else on the row alone.
            if (!isSelected(row)) browser.selectOnly(row.key);
            void Menu.popup(itemActions(selected()), event);
          }}
          renderHeaderCell={(cell) => (
            <Text style={{ paddingLeft: cell.key === "name" ? 29 : 0 }} class={`flex-1 truncate text-xs ${browser.sort().key === cell.key ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{cell.title}</Text>
          )}
          renderCell={(cell) => (
            <If when={rows()[cell.row]}>{(row) => (cell.key === "name" ? <NameCell row={row()} /> : <ValueCell row={row()} column={cell.key} />)}</If>
          )}
        />
        <If when={emptyRows() > 0}>
          <View
            class="absolute right-2.5 bottom-0 left-2.5 overflow-hidden"
            style={{ top: HEADER_HEIGHT + rows().length * ROW_HEIGHT }}
            accessibilityElementsHidden
            onTouchStart={browser.clearSelection}
            onContextMenu={(event) => {
              browser.clearSelection();
              showActions(event.pagePosition, []);
            }}
          >
            <Each of={Array.from({ length: emptyRows() }, (_, index) => rows().length + index)}>
              {(index) => <View class={`shrink-0 rounded-md ${index() % 2 ? "bg-muted" : ""}`} style={{ height: ROW_HEIGHT }} />}
            </Each>
          </View>
        </If>
        <If when={browser.renaming() ? nameAt() : null}>
          {(at) => (
            <View class="absolute" style={{ left: at().x - origin().x, top: at().y - origin().y, width: at().width }}>
              {/* Each item gets an editor of its own, so no name goes to another. */}
              <Each of={[browser.renaming()].filter((key) => key !== null)}>
                {(key) => {
                  const edited = untracked(key);
                  return <NameEditor name={baseName(edited)} onEnd={(name) => endRenaming(edited, name)} />;
                }}
              </Each>
            </View>
          )}
        </If>
      </View>
    </If>
  );
}
