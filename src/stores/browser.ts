import { batch, computed, signal, Storage, type Signal } from "nsh";
import { inferredType } from "../lib/content-type";
import { messageOf } from "../lib/format";
import { baseName, parentPrefix } from "../lib/paths";
import { buildRows, withSelected, type Level, type Sort, type SortKey } from "../lib/rows";
import { headObject, listAll, listFolder } from "../lib/s3";
import type { ObjectInfo } from "../lib/types";
import { bucketsOf, connectionById, loadBuckets, targetOf } from "./connections";
import { toast } from "./toasts";
import { onObjectsChanged, type Location } from "./transfers";

const DEFAULT_TYPE = "application/octet-stream";
const REFRESH_DELAY = 400;

const connection = signal<string | null>(null);
const bucketName = signal<string | null>(null);
const prefixes = signal({ back: [] as string[], current: "", forward: [] as string[] });
const levels = signal<Record<string, Level>>({});
const openFolders = signal(new Set<string>());
const selected = signal(new Set<string>());
const sorting = signal<Sort>({ key: "name", direction: "ascending" });
const query = signal("");
const sizes = signal<Record<string, number | "loading">>({});

export const connectionId = () => connection();
export const bucket = () => bucketName();
export const prefix = () => prefixes().current;
export const canGoBack = () => prefixes().back.length > 0;
export const canGoForward = () => prefixes().forward.length > 0;
export const selection = () => selected();
export const sort = () => sorting();
/** Sorts by a column, or turns the order around when it is sorted by it already. Sizes and dates start with the largest. */
export function sortBy(key: SortKey) {
  sorting.update((now) =>
    now.key === key
      ? { key, direction: now.direction === "ascending" ? "descending" : "ascending" }
      : { key, direction: key === "size" || key === "modified" ? "descending" : "ascending" },
  );
}
export const filter = () => query();
/** Hidden items leave the selection, so no action reaches what the user can't see. */
function keepVisible() {
  const shown = new Set(selectable());
  const kept = [...selected()].filter((key) => shown.has(key));
  if (kept.length !== selected().size) selected.set(new Set(kept));
}
export function setFilter(text: string) {
  query.set(text);
  keepVisible();
}
export const folderSize = (key: string) => sizes()[key];
export const level = () => levels()[prefix()];
export const rows = computed(() => buildRows(levels(), openFolders(), prefix(), sorting(), query()));

export const isRefreshing = () => [prefix(), ...openFolders()].some((key) => levels()[key]?.state === "loading");

/** The open folder as a transfer location, or null without a bucket. */
export function place(): Location | null {
  const id = connection();
  const name = bucketName();
  return id && name ? { connectionId: id, bucket: name, key: prefix() } : null;
}

// Answers for a place the user has left are dropped by comparing this number.
let visit = 0;
const requests = new Map<string, number>();
let nextRequest = 1;

async function loadLevel(key: string) {
  const here = place();
  if (!here) return;
  const request = nextRequest++;
  const visitAtStart = visit;
  requests.set(key, request);
  const put = (value: Level) => {
    if (visit === visitAtStart && requests.get(key) === request) levels.update((all) => ({ ...all, [key]: value }));
  };
  const listing = levels()[key]?.listing ?? null;
  put({ state: "loading", listing });
  try {
    put({ state: "ready", listing: await listFolder(await targetOf(here.connectionId), here.bucket, key) });
    dropMissing(key);
  } catch (error) {
    const message = messageOf(error);
    // With rows on screen, nothing else would tell that they are old.
    if (listing && visit === visitAtStart && requests.get(key) === request) toast.error(`Couldn't refresh: ${message}`);
    put({ state: "failed", listing, error: message });
  }
}

/** Unselects what a reloaded folder no longer shows. Folders in it reload on their own, so only their own rows count here. */
function dropMissing(key: string) {
  if (!levels()[key]?.listing) return;
  const shown = new Set(selectable());
  const childOf = (other: string) => {
    const end = other.indexOf("/", key.length);
    return end < 0 ? other : other.slice(0, end + 1);
  };
  const kept = [...selected()].filter((other) => other === key || !other.startsWith(key) || shown.has(childOf(other)));
  if (kept.length !== selected().size) selected.set(new Set(kept));
}

interface TypeEntry {
  value: Signal<string | null>;
  asked: boolean;
}
const contentTypes = new Map<string, TypeEntry>();
let waiting: { file: ObjectInfo; entry: TypeEntry }[] = [];
let reading = 0;

function typeEntry(file: ObjectInfo) {
  const key = `${file.key}\n${file.lastModified}`;
  let entry = contentTypes.get(key);
  if (!entry) contentTypes.set(key, (entry = { value: signal<string | null>(null), asked: false }));
  return entry;
}

function readTypes() {
  const here = place();
  while (here && reading < 8 && waiting.length) {
    const { file, entry: { value } } = waiting.shift()!;
    reading++;
    void targetOf(here.connectionId)
      .then((target) => headObject(target, here.bucket, file.key))
      .then((meta) => value.set(meta.contentType ?? DEFAULT_TYPE), () => value.set(DEFAULT_TYPE))
      .finally(() => {
        reading--;
        readTypes();
      });
  }
}

/** The file's Content-Type, inferred from its extension when known, or null until a HEAD request finishes. */
export const contentType = (file: ObjectInfo) => inferredType(file.key) ?? typeEntry(file).value();

export function requestTypes(start: number, end: number) {
  // Rows scrolled past before their turn are not worth a request.
  for (const { entry } of waiting) entry.asked = false;
  waiting = [];
  for (const row of rows().slice(start, end)) {
    if (row.kind !== "file" || inferredType(row.file.key)) continue;
    const entry = typeEntry(row.file);
    if (entry.asked) continue;
    entry.asked = true;
    waiting.push({ file: row.file, entry });
  }
  readTypes();
}

function enter() {
  visit++;
  waiting = [];
  contentTypes.clear();
  requests.clear();
  batch(() => {
    levels.set({});
    openFolders.set(new Set());
    selected.set(new Set());
    sizes.set({});
    query.set("");
  });
  anchor = lead = null;
  setRenaming(null);
  void Storage.setItem("place", JSON.stringify({ connection: connection(), bucket: bucketName(), prefix: prefix() }));
  if (bucketName()) void loadLevel(prefix());
}

export function openConnection(id: string | null) {
  batch(() => {
    connection.set(id);
    bucketName.set(null);
    prefixes.set({ back: [], current: "", forward: [] });
  });
  enter();
  if (id && !bucketsOf(id)) void showBuckets(id);
}

/** Loads the buckets, and opens the only one there is. */
export async function showBuckets(id: string) {
  await loadBuckets(id);
  const buckets = bucketsOf(id);
  if (buckets?.state === "ready" && buckets.list.length === 1 && connection() === id && !bucketName()) openBucket(id, buckets.list[0]!.name);
}

export function openBucket(id: string, name: string, at = "") {
  batch(() => {
    connection.set(id);
    bucketName.set(name);
    prefixes.set({ back: [], current: at, forward: [] });
  });
  enter();
  if (!bucketsOf(id)) void loadBuckets(id);
}

export function openPrefix(next: string) {
  if (next === prefix()) return;
  prefixes.update(({ back, current }) => ({ back: [...back, current], current: next, forward: [] }));
  enter();
}

export function goBack() {
  const { back, current, forward } = prefixes();
  if (!back.length) return;
  prefixes.set({ back: back.slice(0, -1), current: back.at(-1)!, forward: [current, ...forward] });
  enter();
}

export function goForward() {
  const { back, current, forward } = prefixes();
  if (!forward.length) return;
  prefixes.set({ back: [...back, current], current: forward[0]!, forward: forward.slice(1) });
  enter();
}

/** Opens what was open when the app quit. */
export async function restorePlace() {
  try {
    const saved = JSON.parse((await Storage.getItem("place")) ?? "null") as { connection: string; bucket: string | null; prefix: string } | null;
    if (!saved || !connectionById(saved.connection)) return;
    if (saved.bucket) openBucket(saved.connection, saved.bucket, saved.prefix);
    else openConnection(saved.connection);
  } catch {
    // A damaged entry only costs the starting place.
  }
}

export function toggleFolder(key: string) {
  const next = new Set(openFolders());
  if (!next.delete(key)) next.add(key);
  openFolders.set(next);
  if (next.has(key)) void loadLevel(key);
  else keepVisible();
}

export const reload = () => loadLevel(prefix());
const shownLevels = () => [prefix(), ...openFolders()];

/** The user's refresh: starts over with nothing selected. */
export function refresh() {
  const id = connection();
  if (!bucketName()) return void (id && showBuckets(id));
  selected.set(new Set());
  contentTypes.clear();
  waiting = [];
  sizes.set({});
  for (const key of shownLevels()) void loadLevel(key);
  // An edited connection starts without its buckets.
  if (id && !bucketsOf(id)) void loadBuckets(id);
}

let stale = new Set<string>();
let reloading = false;
/** Reloads the shown folders that hold what changed, one round at a time: during a long upload, a new round must not cut off the last. */
async function reloadStale() {
  reloading = true;
  while (stale.size) {
    // Many transfers can end together.
    await new Promise((resolve) => setTimeout(resolve, REFRESH_DELAY));
    const keys = [...stale];
    stale = new Set();
    await Promise.all(shownLevels().filter((key) => keys.some((other) => other.startsWith(key))).map(loadLevel));
  }
  reloading = false;
}

/** Hears of a changed object or folder. */
export function objectsChanged(changed: Location) {
  if (changed.connectionId !== connection() || changed.bucket !== bucketName()) return;
  stale.add(changed.key);
  if (!reloading) void reloadStale();
}
onObjectsChanged(objectsChanged);

// The row a Shift press extends from.
let anchor: string | null = null;
// The row the arrow keys go on from.
let lead: string | null = null;
const selectable = () => rows().filter((row) => row.kind !== "note").map((row) => row.key);

export const clearSelection = () => selected.set(new Set());

export function selectOnly(key: string) {
  anchor = lead = key;
  selected.set(new Set([key]));
}

export function toggleSelected(key: string) {
  const next = new Set(selected());
  selected.set(next.delete(key) ? next : withSelected(next, [key]));
  anchor = lead = key;
}

/** Selects from the anchor to `key`, and nothing else. */
export function extendSelection(key: string) {
  const keys = selectable();
  const [from, to] = [keys.indexOf(anchor ?? key), keys.indexOf(key)];
  if (from < 0) return selectOnly(key);
  lead = key;
  selected.set(withSelected(new Set(), keys.slice(Math.min(from, to), Math.max(from, to) + 1)));
}

/** Moves the selection a row up or down, or stretches it there. */
export function selectNext(step: 1 | -1, extend = false) {
  const keys = selectable();
  const at = lead === null ? -1 : keys.indexOf(lead);
  const key = keys[at < 0 ? (step > 0 ? 0 : keys.length - 1) : at + step];
  if (key !== undefined) (extend ? extendSelection : selectOnly)(key);
}

/** The row the keyboard is on. */
export const leadRow = () => rows().findIndex((row) => row.key === lead);

/** Opens the selected folder's row; with `open` false closes it, or goes to the folder around the item. */
export function unfold(open: boolean) {
  const [key, ...others] = selected();
  if (!key || others.length) return;
  if (key.endsWith("/") && openFolders().has(key) !== open) return toggleFolder(key);
  const parent = parentPrefix(key);
  if (!open && parent !== prefix()) selectOnly(parent);
}

let typed = "";
let typedAt = 0;
/** Selects the first item whose name starts with what is typed, as Finder does. */
export function typeToSelect(character: string) {
  typed = Date.now() - typedAt < 1000 ? typed + character : character;
  typedAt = Date.now();
  const key = selectable().find((other) => baseName(other).toLowerCase().startsWith(typed));
  if (key) selectOnly(key);
}

const renamed = signal<string | null>(null);
/** The item whose name is being edited in its row. */
export const renaming = () => renamed();
export const setRenaming = (key: string | null) => renamed.set(key);

/** The keys "select all" covers: the open folder's own items. */
export const topLevelKeys = computed(() => rows().filter((row) => row.kind !== "note" && row.depth === 0).map((row) => row.key));
export const oneFileSelected = computed(() => selected().size === 1 && ![...selected()][0]!.endsWith("/"));

export const selectAll = () => selected.set(new Set(topLevelKeys()));

export async function measureFolder(key: string) {
  const here = place();
  if (!here || sizes()[key] === "loading") return;
  const visitAtStart = visit;
  sizes.update((all) => ({ ...all, [key]: "loading" }));
  try {
    const files = await listAll(await targetOf(here.connectionId), here.bucket, key);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (visit === visitAtStart) sizes.update((all) => ({ ...all, [key]: total }));
  } catch (error) {
    if (visit === visitAtStart) sizes.update(({ [key]: _, ...rest }) => rest);
    toast.error(`Couldn't measure "${baseName(key)}": ${messageOf(error)}`);
  }
}
