import { exists as fileExists, mkdir, readdir, rename, stat, unlink } from "fs/promises";
import { dirname, join } from "path";
import process from "process";
import { computed, signal, Storage, type Signal } from "nsh";
import { eachLimit, retrying } from "../lib/async";
import { typeHeader } from "../lib/content-type";
import { copyRange, downloadFile, uploadFile, type Started } from "../lib/curl";
import type { UploadItem, UploadSource } from "../lib/files";
import { count, messageOf } from "../lib/format";
import { baseName, localPath, pathIdentity } from "../lib/paths";
import {
  abortMultipart,
  completeMultipart,
  copyObject,
  createMultipart,
  deleteObjects,
  exists,
  headObject,
  isTemporary,
  listAll,
  MAX_SINGLE_PUT,
  metadataHeaders,
  putObject,
  S3Error,
  sameStorage,
  signedRequest,
  storageOf,
  uploadPart,
  versionOf,
} from "../lib/s3";
import type { Connection, S3Target } from "../lib/types";
import { connectionById, targetOf } from "./connections";
import { toast } from "./toasts";

const MEMORY_PART = 8 * 1024 ** 2;
/** Larger files on disk go in parts, so a lost connection costs one part. */
const MAX_WHOLE_FILE = 100 * 1024 ** 2;
const DISK_PART = 64 * 1024 ** 2;
const MAX_PARTS = 10_000;
const PROGRESS_INTERVAL = 150;
const SLOW_RENAME = 1000;

export type TransferStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/** An object, or a folder when the key ends with "/". */
export interface Location {
  connectionId: string;
  bucket: string;
  key: string;
}

type Job =
  | { kind: "upload"; to: Location; source: UploadSource }
  | { kind: "download"; from: Location; path: string; size: number; replace: boolean }
  | { kind: "copy"; from: Location; to: Location; size: number; group?: MoveGroup }
  | { kind: "delete"; from: Location; keys: string[]; prefixes: string[] };

interface State {
  status: TransferStatus;
  loaded: number;
  /** Bytes, or objects for a delete; 0 while unknown. */
  total: number;
  /** Smoothed bytes per second while running. */
  rate: number;
  error: string | null;
}

export interface Transfer {
  id: string;
  kind: Job["kind"];
  name: string;
  subtitle: string;
  /** The object it writes. */
  to?: Location;
  /** Local destination path for downloads. */
  localPath?: string;
  state: () => State;
}

interface Entry extends Transfer {
  job: Job;
  use: Use;
  /** The connections as they were when the user asked for this. */
  storages: (Connection | undefined)[];
  state: Signal<State>;
  abort: AbortController | null;
  lane: Lane;
}

interface Lane {
  max: number;
  running: number;
  waiting: Entry[];
}

/** One moved file or folder. Its sources go only when every copy is done. */
interface MoveGroup {
  entries: Entry[];
  /** What each source was when its copy began; a source that changed since is kept. */
  versions: Map<string, string>;
  /** Sources whose copy was checked: a retry only has to delete them, and may have done so already. */
  checked: Set<string>;
  /** How many entries are queued or running. */
  unfinished: number;
  outcome: "pending" | "settling" | "moved" | "failed";
  /** Every group of the same user action, for one summary. */
  batch: MoveGroup[];
  /** Set for a rename: hears how it ended, in place of the summary. */
  onEnd?: (problem: string | null) => void;
  /** A rename stays out of the panel until it takes long or fails. */
  hidden: Signal<boolean>;
}

const entries = signal<Entry[]>([]);
const active = signal(0);
const failures = signal(0);
const expanded = signal(true);
const transferLane: Lane = { max: 4, running: 0, waiting: [] };
/** A rename is done by the server, and must not wait for long uploads. */
const renameLane: Lane = { max: 8, running: 0, waiting: [] };

const shown = computed(() => entries().filter((entry) => !groupOf(entry)?.hidden()));
export const transfers = (): Transfer[] => shown();
export const activeCount = () => active();
export const failedCount = () => failures();
export const panelOpen = () => expanded();
export const setPanelOpen = (open: boolean) => expanded.set(open);

const changeListeners = new Set<(changed: Location) => void>();
/** Hears of every object or folder a transfer changed. */
export const onObjectsChanged = (listener: (changed: Location) => void) => void changeListeners.add(listener);
const changed = (location: Location) => changeListeners.forEach((listener) => listener(location));

const settledListeners = new Set<(summary: { failed: number }) => void>();
/** Fires when the active transfer count drops back to zero. */
export const onBatchSettled = (listener: (summary: { failed: number }) => void) => void settledListeners.add(listener);

/** Aggregate progress across active transfers for the Dock icon, or null when idle. */
export const aggregateProgress = computed<{ value: number | null; state: "normal" | "indeterminate" } | null>(() => {
  const running = entries().filter((entry) => isActive(entry.state().status));
  if (!running.length) return null;
  let loaded = 0;
  let total = 0;
  for (const entry of running) {
    const s = entry.state();
    if (s.total > 0) {
      loaded += Math.min(s.loaded, s.total);
      total += s.total;
    }
  }
  if (total <= 0) return { value: null, state: "indeterminate" };
  return { value: Math.max(0, Math.min(1, loaded / total)), state: "normal" };
});

const isActive = (status: TransferStatus) => status === "queued" || status === "running";
const where = (location: Location) => `${location.bucket}/${location.key}`;

function setState(entry: Entry, change: Partial<State>) {
  const before = entry.state().status;
  entry.state.update((state) => ({ ...state, ...change }));
  const after = entry.state().status;
  if (before === after) return;
  if (isActive(before) !== isActive(after)) {
    const change = isActive(after) ? 1 : -1;
    active.update((n) => n + change);
    const group = groupOf(entry);
    if (group) group.unfinished += change;
  }
  if (before === "failed" || after === "failed") failures.update((n) => n + (after === "failed" ? 1 : -1));
}

const placesOf = (job: Job) => [...("from" in job ? [job.from] : []), ...("to" in job ? [job.to] : [])];

/** An edited connection may lead elsewhere: what was asked for there must not happen here. */
function checkStorages(entry: Entry) {
  placesOf(entry.job).forEach(({ connectionId }, index) => {
    const [then, now] = [entry.storages[index], connectionById(connectionId)];
    const bothHere = then && now && sameStorage({ ...then, id: "then" }, now);
    if (!bothHere) throw new Error("This connection was changed or deleted since. Start this again.");
  });
}

/** Names an item the same through every connection to its storage. The key brings the only slashes. */
function idOf({ connectionId, bucket, key }: Location) {
  const connection = connectionById(connectionId);
  return `${encodeURIComponent(connection ? storageOf(connection) : connectionId)} ${bucket} ${key}`;
}

interface Use {
  /** Items this writes or deletes. */
  changes: string[];
  reads: string[];
}

function useOf(job: Job): Use {
  if (job.kind === "upload") return { changes: [idOf(job.to)], reads: [] };
  if (job.kind === "download") return { changes: [], reads: [idOf(job.from)] };
  if (job.kind === "delete") return { changes: [...job.keys, ...job.prefixes].map((key) => idOf({ ...job.from, key })), reads: [] };
  const [from, to] = [idOf(job.from), idOf(job.to)];
  return job.group ? { changes: [from, to], reads: [] } : { changes: [to], reads: [from] };
}

/** Whether the item, or a folder around it, is in the set. */
function covers(set: Set<string>, id: string) {
  for (let i = id.indexOf("/"); i >= 0; i = id.indexOf("/", i + 1)) if (set.has(id.slice(0, i + 1))) return true;
  return set.has(id);
}

const groupOf = (entry: Entry) => (entry.job.kind === "copy" ? entry.job.group : undefined);
/** A move needs its copies until its sources are gone. */
const inUse = (entry: Entry) => isActive(entry.state().status) || ["pending", "settling"].includes(groupOf(entry)?.outcome ?? "");

/** S3 has no locks: two jobs on one item can leave neither version, so the later one has to wait. */
function checkUnused(changes: string[], own: (entry: Entry) => boolean = () => false) {
  const wanted = new Set(changes);
  const uses = entries().filter((entry) => inUse(entry) && !own(entry)).map((entry) => entry.use);
  const used = new Set(uses.flatMap((use) => [...use.changes, ...use.reads]));
  const clash = changes.find((id) => covers(used, id)) ?? [...used].find((id) => covers(wanted, id));
  if (clash) throw new Error(`"${baseName(clash.replace(/^\S+ \S+ /, ""))}" is still being transferred or changed. Wait for that to finish, then try again.`);
}

/** Whether quitting now would stop a transfer, a move's cleanup or a rename. */
export const isBusy = () => entries().some(inUse);

/** Throws while a transfer uses any of the items; a key that ends with "/" stands for all in that folder. */
export const checkFree = (locations: Location[]) => checkUnused(locations.map(idOf));

const newEntry = (job: Job, name: string, subtitle: string, lane = transferLane): Entry => ({
  id: crypto.randomUUID(),
  kind: job.kind,
  job,
  use: useOf(job),
  to: "to" in job ? job.to : undefined,
  localPath: job.kind === "download" ? job.path : undefined,
  storages: placesOf(job).map(({ connectionId }) => connectionById(connectionId)),
  name,
  subtitle,
  abort: null,
  lane,
  state: signal<State>({ status: "queued", loaded: 0, total: "size" in job ? job.size : 0, rate: 0, error: null }),
});

function enqueue(added: Entry[]) {
  if (!added.length) return;
  checkUnused(added.flatMap((entry) => entry.use.changes));
  entries.update((list) => [...added, ...list]);
  active.update((n) => n + added.length);
  const { lane } = added[0]!;
  if (lane === transferLane) expanded.set(true);
  // One by one: a call takes only so many arguments.
  for (const entry of added) {
    const group = groupOf(entry);
    if (group) group.unfinished++;
    lane.waiting.push(entry);
  }
  pump(lane);
}

function pump(lane: Lane) {
  while (lane.running < lane.max && lane.waiting.length) {
    const entry = lane.waiting.shift()!;
    if (entry.state().status !== "queued") continue;
    lane.running++;
    void run(entry).finally(() => {
      lane.running--;
      pump(lane);
    });
  }
}

async function run(entry: Entry) {
  const abort = (entry.abort = new AbortController());
  setState(entry, { status: "running", rate: 0 });
  let last = 0;
  let lastLoaded = 0;
  let rate = 0;
  const progress = (loaded: number, total: number) => {
    const now = Date.now();
    if (now - last < PROGRESS_INTERVAL || abort.signal.aborted) return;
    if (last > 0 && loaded >= lastLoaded) {
      const instant = ((loaded - lastLoaded) * 1000) / Math.max(1, now - last);
      rate = rate > 0 ? rate * 0.7 + instant * 0.3 : instant;
    }
    last = now;
    lastLoaded = loaded;
    setState(entry, { loaded, total, rate });
  };
  try {
    checkStorages(entry);
    const { job } = entry;
    if (job.kind === "upload") await upload(job, progress, abort.signal);
    else if (job.kind === "download") await download(job, progress, abort.signal);
    else if (job.kind === "copy") await copy(job, progress, abort.signal);
    else await remove(job, progress, abort.signal);
    const { loaded, total } = entry.state();
    setState(entry, { status: "done", loaded: Math.max(loaded, total), rate: 0 });
    if (job.kind === "upload" || job.kind === "copy") changed(job.to);
  } catch (error) {
    if (abort.signal.aborted) setState(entry, { status: "cancelled", rate: 0 });
    else setState(entry, { status: "failed", rate: 0, error: messageOf(error) });
  } finally {
    entry.abort = null;
    const { job } = entry;
    // A delete that stopped halfway still changed the folder.
    if (job.kind === "delete") [...job.keys, ...job.prefixes].forEach((key) => changed({ ...job.from, key }));
    if (job.kind === "copy" && job.group) await settle(job.group);
    if (active() === 0 && !groupOf(entry)?.hidden()) {
      settledListeners.forEach((listener) => listener({ failed: failures() }));
    }
  }
}

/** A transfer waits longer than a click: nobody has to start it again for one bad moment. */
const patiently = <T>(work: () => Promise<T>, signal: AbortSignal) => retrying(work, isTemporary, signal);

type Progress = (loaded: number, total: number) => void;

const tempFolder = () => join(process.dataDir ?? "", "transfers");

async function withTempFile<T>(work: (path: string) => Promise<T>): Promise<T> {
  await mkdir(tempFolder(), { recursive: true });
  const path = join(tempFolder(), crypto.randomUUID());
  try {
    return await work(path);
  } finally {
    await unlink(path).catch(() => {});
  }
}

/** What to clean up if the app is stopped mid-transfer: a hidden part file, or parts on the server, which are billed. */
type Leftover = { path: string } | { to: Location; uploadId: string };
const leftovers = new Map<string, Leftover>();
const saveLeftovers = () => void Storage.setItem("leftovers", JSON.stringify([...leftovers.values()]));

function track(leftover: Leftover) {
  const id = crypto.randomUUID();
  leftovers.set(id, leftover);
  saveLeftovers();
  return () => {
    leftovers.delete(id);
    saveLeftovers();
  };
}

async function abandonUpload(target: S3Target, to: Location, uploadId: string, forget: () => void) {
  try {
    await abortMultipart(target, to.bucket, to.key, uploadId);
    forget();
  } catch (error) {
    if (error instanceof S3Error && error.code === "NoSuchUpload") forget();
    // Otherwise it stays on the list, for the next launch.
  }
}

/** Removes what an earlier run left behind when it was stopped mid-transfer. Needs the connections. */
export async function clearLeftovers() {
  for (const name of await readdir(tempFolder()).catch(() => [])) await unlink(join(tempFolder(), name)).catch(() => {});
  const saved = JSON.parse((await Storage.getItem("leftovers")) ?? "[]") as Leftover[];
  for (const leftover of saved) {
    if ("path" in leftover) await unlink(leftover.path).catch(() => {});
    else if (connectionById(leftover.to.connectionId)) {
      const forget = track(leftover);
      await targetOf(leftover.to.connectionId).then((target) => abandonUpload(target, leftover.to, leftover.uploadId, forget), () => {});
    }
  }
  saveLeftovers();
}

/** Runs a multipart upload, and removes its parts from the server when it does not finish. */
async function multipart(
  target: S3Target,
  to: Location,
  headers: Record<string, string>,
  size: number,
  parts: number,
  parallel: number,
  sendPart: (uploadId: string, index: number) => Promise<string>,
  signal: AbortSignal,
) {
  const uploadId = await createMultipart(target, to.bucket, to.key, headers, signal);
  const forget = track({ to, uploadId });
  try {
    const etags = new Array<string>(parts);
    await eachLimit([...etags.keys()], parallel, async (index) => {
      signal.throwIfAborted();
      etags[index] = await patiently(() => sendPart(uploadId, index), signal);
    });
    const before = await findObject(to).catch(() => undefined);
    await patiently(() => completeMultipart(target, to.bucket, to.key, uploadId, etags, signal), signal).catch(async (error) => {
      // When only the answer to the first try got lost, the upload is gone because the file is there.
      if (before === undefined || !(error instanceof S3Error) || error.code !== "NoSuchUpload") throw error;
      const now = await findObject(to);
      if (now?.size !== size || (before && versionOf(before) === versionOf(now))) throw error;
    });
    forget();
  } catch (error) {
    await abandonUpload(target, to, uploadId, forget);
    throw error;
  }
}

async function uploadPath(
  target: S3Target,
  to: Location,
  path: string,
  headers: Record<string, string>,
  progress: Progress,
  signal: AbortSignal,
) {
  const { size, mtimeMs } = await stat(path);
  progress(0, size);
  if (size <= MAX_WHOLE_FILE) {
    const send = () => uploadFile(signedRequest(target, to.bucket, to.key, { method: "PUT", headers }), path, { signal, onProgress: (fraction) => progress(fraction * size, size) });
    await patiently(send, signal);
    return;
  }
  const partSize = Math.max(DISK_PART, Math.ceil(size / MAX_PARTS));
  // One part at a time: each needs a copy on disk while it is sent.
  await multipart(target, to, headers, size, Math.ceil(size / partSize), 1, (uploadId, index) => {
    const start = index * partSize;
    const end = Math.min(size, start + partSize);
    return withTempFile(async (part) => {
      await copyRange(path, start, end - 1, part, { signal }).finally(async () => {
        const now = await stat(path);
        // Parts of two versions would make a broken file.
        if (now.size !== size || now.mtimeMs !== mtimeMs) throw new Error("The file changed during the upload.");
      });
      const query = { partNumber: String(index + 1), uploadId };
      return uploadFile(signedRequest(target, to.bucket, to.key, { method: "PUT", query }), part, {
        signal,
        onProgress: (fraction) => progress(start + fraction * (end - start), size),
      });
    });
  }, signal);
}

async function uploadBytes(target: S3Target, to: Location, file: File, progress: Progress, signal: AbortSignal) {
  progress(0, file.size);
  if (file.size <= MEMORY_PART) return putObject(target, to.bucket, to.key, await file.bytes(), typeHeader(to.key), signal);
  let sent = 0;
  await multipart(target, to, typeHeader(to.key), file.size, Math.ceil(file.size / MEMORY_PART), 4, async (uploadId, index) => {
    const bytes = await file.slice(index * MEMORY_PART, (index + 1) * MEMORY_PART).bytes();
    const etag = await uploadPart(target, to.bucket, to.key, uploadId, index + 1, bytes, signal);
    progress((sent += bytes.length), file.size);
    return etag;
  }, signal);
}

async function upload({ to, source }: Job & { kind: "upload" }, progress: Progress, signal: AbortSignal) {
  const target = await targetOf(to.connectionId);
  if ("path" in source) await uploadPath(target, to, source.path, typeHeader(to.key), progress, signal);
  else await uploadBytes(target, to, source.file, progress, signal);
}

/** Streams an object to `path`, watching the file grow for progress. */
async function fetchTo(target: S3Target, from: Location, path: string, size: number, progress: Progress, signal: AbortSignal) {
  progress(0, size);
  const started: Started = { etag: "" };
  const length = () => stat(path).then((s) => s.size, () => 0);
  const watch = setInterval(() => void stat(path).then((s) => progress(s.size, size), () => {}), PROGRESS_INTERVAL * 2);
  try {
    for (let most = 0; ; ) {
      try {
        return await patiently(() => downloadFile(signedRequest(target, from.bucket, from.key), path, started, { signal }), signal);
      } catch (error) {
        // A bad connection that still brings new bytes gets there in the end.
        const now = await length();
        if (!started.etag || !isTemporary(error) || now <= most) throw error;
        most = now;
      }
    }
  } finally {
    clearInterval(watch);
  }
}

/** Has Gatekeeper check a download before it runs. LSFileQuarantineEnabled would mark the app's own updates too. */
async function quarantine(path: string) {
  const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};Pailful;`;
  // Some disks can't hold the mark; the download is still good.
  await process.run("/usr/bin/xattr", ["-w", "com.apple.quarantine", mark, path]).catch(() => {});
}

const claimed = new Set<string>();

async function download({ from, path, size, replace }: Job & { kind: "download" }, progress: Progress, signal: AbortSignal) {
  const taken = new Error(`"${baseName(path)}" already exists in the destination folder.`);
  const identity = pathIdentity(path);
  if (claimed.has(identity)) throw taken;
  claimed.add(identity);
  try {
    if (!replace && (await fileExists(path))) throw taken;
    const target = await targetOf(from.connectionId);
    await mkdir(dirname(path), { recursive: true });
    const part = join(dirname(path), `.${crypto.randomUUID().slice(0, 8)}.pailful-part`);
    const forget = track({ path: part });
    try {
      await fetchTo(target, from, part, size, progress, signal);
      await quarantine(part);
      if (!replace && (await fileExists(path))) throw taken;
      await rename(part, path);
    } catch (error) {
      await unlink(part).catch(() => {});
      throw error;
    } finally {
      forget();
    }
  } finally {
    claimed.delete(identity);
  }
}

/** Whether a retry of this only deletes a moved original. */
export const onlyDeletes = (job: Job) => job.kind === "copy" && !!job.group?.checked.has(job.from.key);

async function copy(job: Job & { kind: "copy" }, progress: Progress, signal: AbortSignal) {
  if (onlyDeletes(job)) return;
  const { from, to, group } = job;
  const source = await targetOf(from.connectionId);
  const meta = await headObject(source, from.bucket, from.key, signal);
  group?.versions.set(from.key, versionOf(meta));
  if (from.connectionId === to.connectionId && meta.size <= MAX_SINGLE_PUT) {
    progress(0, meta.size);
    const headers = meta.storageClass ? { "x-amz-storage-class": meta.storageClass } : undefined;
    await copyObject(source, from, to, headers, signal);
    return;
  }
  const target = await targetOf(to.connectionId);
  // Another provider may not know this storage class.
  const headers = metadataHeaders({ ...meta, storageClass: null });
  if (!meta.size) return putObject(target, to.bucket, to.key, new Uint8Array(0), headers, signal);
  await withTempFile(async (path) => {
    // The first half of the bar is the download, the second the upload.
    await fetchTo(source, from, path, meta.size, (loaded) => progress(loaded / 2, meta.size), signal);
    await uploadPath(target, to, path, headers, (loaded) => progress((meta.size + loaded) / 2, meta.size), signal);
  });
}

async function remove({ from, keys, prefixes }: Job & { kind: "delete" }, progress: Progress, signal: AbortSignal) {
  const target = await targetOf(from.connectionId);
  const all = new Set(keys);
  for (const prefix of prefixes) {
    for (const file of await listAll(target, from.bucket, prefix, signal)) all.add(file.key);
  }
  progress(0, all.size);
  await deleteObjects(target, from.bucket, [...all], (done) => progress(done, all.size), signal);
}

const findObject = async ({ connectionId, bucket, key }: Location) =>
  headObject(await targetOf(connectionId), bucket, key).catch((error) => {
    if (error instanceof S3Error && error.status === 404) return null;
    throw error;
  });

/** Throws unless the source is what was copied and its copy is there. */
async function checkCopy({ from, to }: Job & { kind: "copy" }, { versions, checked }: MoveGroup) {
  const original = await findObject(from);
  // An earlier try deleted it.
  if (!original && checked.has(from.key)) return;
  checked.delete(from.key);
  if (!original || versionOf(original) !== versions.get(from.key)) throw new Error(`"${from.key}" changed during the move`);
  // A retry can come long after the other copies were made.
  const copied = await findObject(to);
  if (copied?.size !== original.size) throw new Error(`the copy of "${from.key}" is no longer there`);
  // Two addresses can lead to one storage: then this is the original, not a copy.
  if (from.bucket === to.bucket && from.key === to.key && versionOf(copied) === versionOf(original)) throw new Error(`"${from.key}" is the same file in both places`);
  checked.add(from.key);
}

/** Once a moved item's copies have all ended, deletes its sources if every one of them succeeded. */
async function settle(group: MoveGroup) {
  if (group.unfinished || group.outcome !== "pending") return;
  const copied = group.entries.every((entry) => entry.state().status === "done");
  group.outcome = copied ? "settling" : "failed";
  let problem = copied ? null : (group.entries.find((entry) => entry.state().error)?.state().error ?? "it was cancelled.");
  if (copied) {
    const { from } = group.entries[0]!.job as Job & { kind: "copy" };
    const keys = [...group.versions.keys()];
    let stuck: Entry | undefined;
    try {
      checkStorages(group.entries[0]!);
      const target = await targetOf(from.connectionId);
      await eachLimit(group.entries, 8, (entry) =>
        checkCopy(entry.job as Job & { kind: "copy" }, group).catch((error) => {
          stuck ??= entry;
          throw error;
        }),
      );
      await deleteObjects(target, from.bucket, keys);
      group.outcome = "moved";
    } catch (error) {
      group.outcome = "failed";
      problem = `Copied, but the original was kept: ${messageOf(error)}`;
      stuck ??= group.entries[0]!;
      // It may have been cleared from the list while it said Done.
      if (!find(stuck.id)) entries.update((list) => [stuck!, ...list]);
      setState(stuck, { status: "failed", error: problem });
      if (!group.onEnd) toast.error(problem);
    }
    // A delete that stopped halfway still changed the folder.
    keys.forEach((key) => changed({ ...from, key }));
  }
  if (group.onEnd) {
    if (problem) group.hidden.set(false);
    else drop((entry) => groupOf(entry) === group);
    group.onEnd(problem);
    // A retry from the panel ends as any move does.
    group.onEnd = undefined;
    return;
  }
  if (group.batch.some((other) => other.outcome === "pending" || other.outcome === "settling")) return;
  const moved = group.batch.filter((other) => other.outcome === "moved").length;
  const kept = group.batch.length - moved;
  if (!kept) toast.success(`Moved ${count(moved, "item")}`);
  else if (moved) toast.error(`Moved ${count(moved, "item")}. ${count(kept, "item")} stayed at the source.`);
  else toast.error(`Move failed. ${count(kept, "item")} stayed at the source.`);
}

export function enqueueUploads(folder: Location, items: UploadItem[]) {
  const names = new Set<string>();
  for (const { relativeKey } of items) {
    if (names.has(relativeKey)) throw new Error(`two of the items are named "${relativeKey}", so one would replace the other.`);
    names.add(relativeKey);
  }
  enqueue(
    items.map(({ source, relativeKey }) => {
      const to = { ...folder, key: folder.key + relativeKey };
      return newEntry({ kind: "upload", to, source }, relativeKey, where(to));
    }),
  );
}

/** Downloads one object to the exact path the user chose. */
export function enqueueDownload(from: Location, size: number, path: string) {
  enqueue([newEntry({ kind: "download", from, path, size, replace: true }, baseName(from.key), where(from))]);
}

/** Every object the keys name, folders expanded; keys that end with "/" are placeholders of empty folders. */
export async function expand(place: Location, keys: string[], signal?: AbortSignal) {
  const target = await targetOf(place.connectionId);
  const items = new Array<{ root: string; files: { key: string; size: number }[] }>(keys.length);
  await eachLimit([...keys.entries()], 8, async ([index, root]) => {
    const files = root.endsWith("/")
      ? await listAll(target, place.bucket, root, signal)
      : [{ key: root, size: (await headObject(target, place.bucket, root, signal)).size }];
    items[index] = { root, files };
  });
  return items;
}

/** Downloads files and folders into `folder`, keeping their paths below `place.key`. `folder` stands for `place.key` itself. */
export async function enqueueDownloads(place: Location, keys: string[], folder: string, replace = false, skipExisting = false) {
  await mkdir(folder, { recursive: true });
  const added: Entry[] = [];
  for (const { files } of await expand(place, keys)) {
    for (const { key, size } of files) {
      const relativeKey = key.slice(place.key.length);
      if (!relativeKey) continue;
      const from = { ...place, key };
      let path: string;
      try {
        path = localPath(folder, relativeKey.replace(/\/$/, ""));
      } catch (error) {
        toast.error(messageOf(error));
        continue;
      }
      if (key.endsWith("/")) await mkdir(path, { recursive: true });
      else if (skipExisting && (await fileExists(path))) continue;
      else added.push(newEntry({ kind: "download", from, path, size, replace }, relativeKey, where(from)));
    }
  }
  enqueue(added);
}

const newGroup = (batch: MoveGroup[]): MoveGroup => ({ entries: [], versions: new Map(), checked: new Set(), unfinished: 0, outcome: "pending", batch, hidden: signal(false) });

/** Copies files and folders into the folder `to`; with `move`, each source goes once all of it was copied. */
export async function enqueueCopies(place: Location, keys: string[], to: Location, move: boolean, signal?: AbortSignal) {
  const batch: MoveGroup[] = [];
  const added: Entry[] = [];
  const targets = new Set<string>();
  for (const { root, files } of await expand(place, keys, signal)) {
    if (!files.length) continue;
    const group = move ? newGroup(batch) : undefined;
    const parent = root.slice(0, root.length - baseName(root).length - (root.endsWith("/") ? 1 : 0));
    for (const { key, size } of files) {
      const relativeKey = key.slice(parent.length);
      const target = { ...to, key: to.key + relativeKey };
      // A move would delete both sources after one copy replaced the other.
      if (targets.has(target.key)) throw new Error(`Two of the selected items are named "${relativeKey}".`);
      targets.add(target.key);
      const entry = newEntry({ kind: "copy", from: { ...place, key }, to: target, size, group }, relativeKey, where(target));
      group?.entries.push(entry);
      added.push(entry);
    }
    if (group) batch.push(group);
  }
  signal?.throwIfAborted();
  enqueue(added);
}

/** Gives an item another key in its bucket. Ends when the old one is gone, or throws; the panel then has what a retry needs. */
export async function renameItem(from: Location, key: string) {
  const to = { ...from, key };
  checkFree([from, to]);
  if (from.key.endsWith("/") && key.startsWith(from.key)) throw new Error("A folder can't be moved into itself.");
  if (await exists(await targetOf(from.connectionId), from.bucket, key)) throw new Error(`"${key}" already exists.`);
  const [item] = await expand(from, [from.key]);
  if (!item!.files.length) throw new Error(`"${from.key}" is no longer there.`);
  const group = newGroup([]);
  group.batch.push(group);
  group.hidden.set(true);
  for (const file of item!.files) {
    const target = { ...to, key: key + file.key.slice(from.key.length) };
    group.entries.push(newEntry({ kind: "copy", from: { ...from, key: file.key }, to: target, size: file.size, group }, baseName(target.key), where(target), renameLane));
  }
  // Nothing else may work in either folder meanwhile, not even on other names.
  group.entries[0]!.use.changes.push(idOf(from), idOf(to));
  await new Promise<void>((resolve, reject) => {
    group.onEnd = (problem) => (problem ? reject(new Error(problem)) : resolve());
    enqueue(group.entries);
    setTimeout(() => group.hidden.set(false), SLOW_RENAME);
  });
}

export function enqueueDelete(place: Location, keys: string[]) {
  const files = keys.filter((key) => !key.endsWith("/"));
  const prefixes = keys.filter((key) => key.endsWith("/"));
  const name = keys.length === 1 ? baseName(keys[0]!) : `${keys.length} items`;
  enqueue([newEntry({ kind: "delete", from: place, keys: files, prefixes }, name, where(place))]);
}

const find = (id: string) => entries().find((entry) => entry.id === id);

export function cancelTransfer(id: string) {
  const entry = find(id);
  if (!entry || !isActive(entry.state().status)) return;
  if (entry.abort) return entry.abort.abort();
  setState(entry, { status: "cancelled" });
  if (entry.job.kind === "copy" && entry.job.group) void settle(entry.job.group);
}

/** What a retry would do, for the user to confirm, or null when there is nothing to retry. Throws while something else uses its items. */
export function retryJob(id: string): Job | null {
  const entry = find(id);
  if (!entry || !["failed", "cancelled"].includes(entry.state().status)) return null;
  // Retrying one copy of a move can delete the sources of them all.
  const own = new Set(groupOf(entry)?.entries ?? [entry]);
  checkUnused([...own].flatMap(({ use }) => use.changes), (other) => own.has(other));
  return entry.job;
}

export function retryTransfer(id: string) {
  const entry = find(id);
  if (!entry || !retryJob(id)) return;
  const group = groupOf(entry);
  if (group) group.outcome = "pending";
  setState(entry, { status: "queued", loaded: 0, rate: 0, error: null });
  entry.lane.waiting.push(entry);
  pump(entry.lane);
}

export function cancelAll() {
  for (const entry of entries()) {
    if (isActive(entry.state().status)) cancelTransfer(entry.id);
  }
}

export const failedIds = () => entries().filter((entry) => entry.state().status === "failed").map((entry) => entry.id);
export const hasFinished = () => entries().some((entry) => !isActive(entry.state().status));

function drop(gone: (entry: Entry) => boolean) {
  const removed = entries().filter(gone);
  failures.update((n) => n - removed.filter((entry) => entry.state().status === "failed").length);
  entries.update((list) => list.filter((entry) => !gone(entry)));
}

export const removeTransfer = (id: string) => drop((entry) => entry.id === id && !isActive(entry.state().status));
export const clearFinished = () => drop((entry) => !isActive(entry.state().status));
