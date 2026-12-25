import { exists as fileExists } from "fs/promises";
import process from "process";
import { Clipboard } from "nsh";
import { AlertDialog } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { fileURLToPath } from "url";
import { eachLimit } from "../lib/async";
import { friendlyConnectionError } from "../lib/connection-errors";
import { filesUnder, type UploadItem } from "../lib/files";
import { count, messageOf } from "../lib/format";
import { baseName, localPath, parentPrefix, publicUrl } from "../lib/paths";
import { createFolder, deleteBucket as removeBucket, exists, headObject, presignedUrl } from "../lib/s3";
import type { Connection } from "../lib/types";
import * as browser from "./browser";
import { connectionById, isReadOnly, loadBuckets, publicAddressOf, removeConnection, targetOf, testConnection } from "./connections";
import { openDialog } from "./dialogs";
import { toast } from "./toasts";
import { checkFree, enqueueDelete, enqueueDownload, enqueueDownloads, enqueueUploads, expand, failedIds, onlyDeletes, renameItem, retryJob, retryTransfer, type Location } from "./transfers";

/** Runs a user action and shows its failure. */
export async function attempt(what: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    toast.error(`${what} failed: ${messageOf(error)}`);
  }
}

export async function confirm(title: string, description: string, label: string, destructive = true) {
  const { action } = await AlertDialog.show({
    title,
    description,
    closeOnEscape: true,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "yes", label, role: destructive ? "destructive" : "default" },
    ],
  });
  return action === "yes";
}

/** Whether things can be changed there, and tells the user when not. The requests themselves are refused too. */
function canChange({ connectionId }: Location) {
  if (!isReadOnly(connectionId)) return true;
  toast.error(`“${connectionById(connectionId)!.name}” is read-only. To change its files, turn that off in Edit Connection.`);
  return false;
}

export type ReplaceChoice = { action: "replace" | "cancel" } | { action: "skip"; taken: Set<string> };

/** Asks before anything in `folder` is replaced. `names` are top-level names, folders ending in "/". */
export async function mayReplace(folder: Location, names: string[]): Promise<ReplaceChoice> {
  // What is still on its way there would not be found below.
  checkFree(names.map((name) => ({ ...folder, key: folder.key + name })));
  return confirmReplace(folder, names);
}

async function confirmReplace(folder: Location, names: string[]): Promise<ReplaceChoice> {
  const unique = [...new Set(names)];
  const target = await targetOf(folder.connectionId);
  const taken: string[] = [];
  await eachLimit(unique, 8, async (name) => {
    if (await exists(target, folder.bucket, folder.key + name)) taken.push(name);
  });
  if (!taken.length) return { action: "replace" };
  const shown = taken.slice(0, 5).map((name) => `“${name.replace(/\/$/, "")}”`).join(", ");
  const more = taken.length > 5 ? ` and ${taken.length - 5} more` : "";
  const canSkip = taken.length < unique.length;
  const { action } = await AlertDialog.show({
    title: `Replace existing ${taken.length === 1 ? "item" : "items"}?`,
    description: `${shown}${more} already ${taken.length === 1 ? "exists" : "exist"} here. Files with the same names will be replaced. You can't undo this.`,
    closeOnEscape: true,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      ...(canSkip ? [{ id: "skip", label: "Skip Existing", role: "default" as const }] : []),
      { id: "replace", label: "Replace", role: "destructive" },
    ],
  });
  if (action === "skip") return { action: "skip", taken: new Set(taken) };
  return { action: action === "replace" ? "replace" : "cancel" };
}

async function upload(folder: Location, items: UploadItem[]) {
  if (!items.length) return toast.info("There are no files to upload.");
  const topName = (relativeKey: string) => relativeKey.replace(/\/.*/, "/");
  const choice = await mayReplace(folder, items.map(({ relativeKey }) => topName(relativeKey)));
  if (choice.action === "cancel") return;
  const kept = choice.action === "skip" ? items.filter(({ relativeKey }) => !choice.taken.has(topName(relativeKey))) : items;
  if (!kept.length) return toast.info("All selected items already exist and were skipped.");
  enqueueUploads(folder, kept);
}

const uploadFrom = (pick: () => Promise<string[]>) =>
  attempt("Upload", async () => {
    const folder = browser.place();
    if (!folder || !canChange(folder)) return;
    const paths = await pick();
    if (paths.length) await upload(folder, await filesUnder(paths));
  });

export const uploadFiles = () => uploadFrom(() => FileDialog.openFiles());

export const uploadFolder = () =>
  uploadFrom(async () => {
    const path = await FileDialog.openFolder();
    return path ? [path] : [];
  });

export const uploadDropped = (urls: string[]) => uploadFrom(async () => urls.map((url) => fileURLToPath(url)));

/** Makes "untitled folder" and lets the user name it in its row, as Finder does. */
export const newFolder = () =>
  attempt("New folder", async () => {
    const folder = browser.place();
    if (!folder || !canChange(folder)) return;
    const target = await targetOf(folder.connectionId);
    let name = "untitled folder";
    for (let n = 2; await exists(target, folder.bucket, `${folder.key}${name}/`); n++) name = `untitled folder ${n}`;
    const key = `${folder.key}${name}/`;
    await createFolder(target, folder.bucket, key);
    browser.setFilter("");
    await browser.reload();
    if (browser.prefix() !== folder.key || browser.bucket() !== folder.bucket) return;
    // Another name is being edited by now: leave it alone.
    if (browser.renaming()) return;
    browser.selectOnly(key);
    browser.setRenaming(key);
  });

export function startRenaming(key: string) {
  const folder = browser.place();
  if (folder && canChange(folder)) browser.setRenaming(key);
}

/** A slash in the name moves the item; one at the start begins at the top of the bucket. */
export const rename = (key: string, name: string) =>
  attempt("Rename", async () => {
    // Untouched, a name keeps even the spaces around it.
    if (name === baseName(key)) return;
    const folder = browser.place();
    const clean = name.trim().replace(/\/+$/, "");
    if (!folder || !clean || clean === baseName(key) || !canChange(folder)) return;
    const next = (clean.startsWith("/") ? clean.replace(/^\/+/, "") : parentPrefix(key) + clean) + (key.endsWith("/") ? "/" : "");
    await renameItem({ ...folder, key }, next);
    // Only what stays in view stays selected: nobody expects Delete to reach a hidden item.
    const here = browser.place();
    const inView =
      here?.connectionId === folder.connectionId &&
      here.bucket === folder.bucket &&
      parentPrefix(next) === parentPrefix(key) &&
      baseName(next).toLowerCase().includes(browser.filter().trim().toLowerCase());
    if (inView && browser.selection().has(key)) browser.selectOnly(next);
  });

export const remove = (keys: string[]) =>
  attempt("Delete", async () => {
    const folder = browser.place();
    if (!folder || !keys.length || !canChange(folder)) return;
    await confirmDelete(folder, keys, () => {
      enqueueDelete(folder, keys);
      browser.clearSelection();
    });
  });

async function confirmDelete(folder: Location, keys: string[], remove: () => void) {
  const names = keys.map((key) => key.slice(folder.key.length));
  // An alert can't scroll, and every item has to be there to see.
  if (names.length > 10) return openDialog({ kind: "delete", names, onConfirm: () => void attempt("Delete", async () => remove()) });
  const folders = keys.some((key) => key.endsWith("/")) ? "\n\nFolders are deleted with everything in them." : "";
  if (await confirm(`Delete ${count(keys.length, "item")}?`, `${names.join("\n")}${folders}\n\nYou can't undo this.`, "Delete")) remove();
}

/** Asks again before a retry replaces or deletes: much can have changed since the first try. */
export const retry = (id: string) =>
  attempt("Retry", async () => {
    const job = retryJob(id);
    if (!job) return;
    if (job.kind === "delete") return confirmDelete(job.from, [...job.keys, ...job.prefixes], () => retryTransfer(id));
    if ("to" in job && !onlyDeletes(job)) {
      const parent = parentPrefix(job.to.key);
      if ((await confirmReplace({ ...job.to, key: parent }, [job.to.key.slice(parent.length)])).action !== "replace") return;
    }
    retryTransfer(id);
  });

export const retryAllFailed = () =>
  attempt("Retry", async () => {
    const ids = failedIds();
    if (!ids.length) return;
    if (ids.length === 1) return retry(ids[0]!);
    if (!(await confirm(`Retry ${count(ids.length, "failed transfer")}?`, "Failed uploads, copies, moves, or deletes may replace or remove items at their destination.", "Retry All", false))) return;
    for (const id of ids) retryTransfer(id);
  });

export const revealInFinder = (path: string) =>
  attempt("Reveal in Finder", async () => {
    const { code } = await process.run("/usr/bin/open", ["-R", path]);
    if (code !== 0) throw new Error("Finder couldn't show that file.");
  });

export const download = (keys: string[]) =>
  attempt("Download", async () => {
    const folder = browser.place();
    if (!folder || !keys.length) return;
    const [key] = keys as [string];
    if (keys.length === 1 && !key.endsWith("/")) {
      const path = await FileDialog.saveFile({ fileName: baseName(key), buttonLabel: "Download" });
      if (!path) return;
      const { size } = await headObject(await targetOf(folder.connectionId), folder.bucket, key);
      return enqueueDownload({ ...folder, key }, size, path);
    }
    const single = keys.length === 1;
    const path = await FileDialog.saveFile({
      fileName: single ? baseName(key) : baseName(folder.key) || folder.bucket,
      title: `Download ${count(keys.length, "item")} into a new folder`,
      buttonLabel: "Download",
    });
    // The name chosen is the folder the items go into.
    if (!path) return;
    const place = single ? { ...folder, key } : folder;
    const expanded = await expand(place, keys);
    const localFiles = expanded.flatMap(({ files }) => files.filter((f) => !f.key.endsWith("/")).map((f) => f.key.slice(place.key.length)).filter(Boolean));
    const taken: string[] = [];
    await eachLimit(localFiles, 8, async (rel) => {
      try {
        if (await fileExists(localPath(path, rel))) taken.push(rel);
      } catch {
        // localPath rejects unsafe keys later when enqueueing.
      }
    });
    let conflict: "replace" | "skip" = "replace";
    if (taken.length) {
      const shown = taken.slice(0, 5).map((name) => `“${baseName(name)}”`).join(", ");
      const more = taken.length > 5 ? ` and ${taken.length - 5} more` : "";
      const canSkip = taken.length < localFiles.length;
      const { action } = await AlertDialog.show({
        title: `Replace existing ${taken.length === 1 ? "file" : "files"}?`,
        description: `${shown}${more} already ${taken.length === 1 ? "exists" : "exist"} in the destination folder.`,
        closeOnEscape: true,
        actions: [
          { id: "cancel", label: "Cancel", role: "cancel" },
          ...(canSkip ? [{ id: "skip", label: "Skip Existing", role: "default" as const }] : []),
          { id: "replace", label: "Replace", role: "destructive" },
        ],
      });
      if (action === "cancel") return;
      conflict = action === "skip" ? "skip" : "replace";
    }
    await enqueueDownloads(place, keys, path, conflict === "replace", conflict === "skip");
  });

const at = (key: string): Location | null => {
  const folder = browser.place();
  return folder && { ...folder, key };
};

export function preview(key: string) {
  const object = at(key);
  if (object) openDialog({ kind: "preview", object });
}

export function info(key: string, edit = false) {
  const object = at(key);
  if (object && (!edit || canChange(object))) openDialog({ kind: "info", object, edit });
}

export function copyTo(keys: string[], move: boolean) {
  const from = browser.place();
  if (from && keys.length && (!move || canChange(from))) openDialog({ kind: "copy", from, keys, move });
}

async function copyLines(lines: string[], done: string) {
  if ((await Clipboard.writeText(lines.join("\n"))) === "failed") throw new Error("the clipboard can't be used right now.");
  toast.success(done);
}

const EXPIRY_LABELS: Record<number, string> = { 900: "15 minutes", 3600: "1 hour", 86_400: "24 hours", 604_800: "7 days" };

/** Copies links that open the files without a key, for `expires` seconds (default 1 hour). */
export const copyLinks = (place: Location, keys: string[], expires = 3600) =>
  attempt("Copy", async () => {
    const target = await targetOf(place.connectionId);
    const many = keys.length > 1;
    const duration = EXPIRY_LABELS[expires] ?? `${expires} seconds`;
    await copyLines(
      keys.map((key) => presignedUrl(target, place.bucket, key, undefined, expires)),
      `${many ? `${keys.length} links` : "Link"} copied. Anyone with ${many ? "them" : "it"} can open the ${many ? "files" : "file"} for ${duration}.`,
    );
  });

/** Copies the lasting addresses of files in a public bucket, and asks for the bucket's address first when it isn't known. */
export const copyPublicUrls = (place: Location, keys: string[]) =>
  attempt("Copy", async () => {
    const address = publicAddressOf(place.connectionId, place.bucket);
    if (!address) return openDialog({ kind: "publicAddress", place, keys });
    await copyLines(keys.map((key) => publicUrl(address, key)), keys.length > 1 ? `${keys.length} public URLs copied` : "Public URL copied");
  });

export const copyPaths = (keys: string[]) =>
  attempt("Copy", () => copyLines(keys, keys.length > 1 ? `${keys.length} paths copied` : "Path copied"));

export const copyS3Uri = (bucket: string, key = "") =>
  attempt("Copy", () => copyLines([`s3://${bucket}${key ? `/${key}` : ""}`], "s3:// URI copied"));

export const copyS3Uris = (bucket: string, keys: string[]) =>
  attempt("Copy", () => copyLines(keys.map((key) => `s3://${bucket}/${key}`), keys.length > 1 ? `${keys.length} s3:// URIs copied` : "s3:// URI copied"));

export const deleteBucket = (connectionId: string, bucket: string) =>
  attempt("Delete bucket", async () => {
    if (!canChange({ connectionId, bucket, key: "" })) return;
    if (!(await confirm(`Delete bucket “${bucket}”?`, "The bucket must be empty. You can't undo this.", "Delete"))) return;
    await removeBucket(await targetOf(connectionId), bucket);
    await loadBuckets(connectionId);
    if (browser.connectionId() === connectionId && browser.bucket() === bucket) browser.openConnection(connectionId);
    toast.success("Bucket deleted");
  });

export function open(key: string) {
  if (key.endsWith("/")) browser.openPrefix(key);
  else preview(key);
}

export async function testSaved(connection: Connection) {
  try {
    toast.success(`Found ${count(await testConnection(await targetOf(connection.id)), "bucket")}`);
  } catch (error) {
    toast.error(`Test failed: ${friendlyConnectionError(error, !!connection.bucketFilter)}`);
  }
}

export const deleteConnection = (connection: Connection) =>
  attempt("Delete", async () => {
    const sure = await confirm(
      `Delete “${connection.name}”?`,
      "This removes the connection and its saved secret from this Mac. Your buckets and files are not affected.",
      "Delete",
    );
    if (!sure) return;
    await removeConnection(connection.id);
    if (browser.connectionId() === connection.id) browser.openConnection(null);
    toast.success("Connection deleted");
  });
