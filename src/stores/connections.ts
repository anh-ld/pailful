import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { join } from "path";
import process from "process";
import { signal } from "nsh";
import { messageOf } from "../lib/format";
import { deleteSecret, loadSecret, saveSecret } from "../lib/keychain";
import { listBuckets, listFolder } from "../lib/s3";
import type { BucketInfo, Connection, S3Target } from "../lib/types";

export type ConnectionInput = Omit<Connection, "id"> & { secret: string };
export type BucketList = { state: "loading" | "ready"; list: BucketInfo[] } | { state: "failed"; error: string };

const saved = signal<Connection[]>([]);
const bucketLists = signal<Record<string, BucketList>>({});
// Secrets stay in memory after the first read, so browsing does not start `security` for every request.
const secrets = new Map<string, string>();

export const connections = () => saved();
export const connectionById = (id: string | null) => saved().find((c) => c.id === id);
export const bucketsOf = (id: string): BucketList | undefined => bucketLists()[id];
export function bucketListOf(id: string): BucketInfo[] {
  const current = bucketsOf(id);
  const list = current && "list" in current ? current.list : [];
  const pinned = new Set(connectionById(id)?.pinnedBuckets ?? []);
  if (!pinned.size) return list;
  return [...list.filter((b) => pinned.has(b.name)), ...list.filter((b) => !pinned.has(b.name))];
}

export const isBucketPinned = (id: string, bucket: string) => !!connectionById(id)?.pinnedBuckets?.includes(bucket);

export async function togglePinBucket(id: string, bucket: string) {
  await store(
    saved().map((connection) => {
      if (connection.id !== id) return connection;
      const current = connection.pinnedBuckets ?? [];
      const next = current.includes(bucket) ? current.filter((name) => name !== bucket) : [...current, bucket];
      return { ...connection, pinnedBuckets: next };
    }),
  );
}

let unreadable = false;
const dataFile = () => join(process.dataDir ?? "", "connections.json");

/** Reads the saved connections. A damaged file is reported, never treated as empty: saving would erase it. */
export async function loadConnections() {
  try {
    const list = JSON.parse(await readFile(dataFile(), "utf8")) as Connection[];
    if (!Array.isArray(list)) throw new Error("the file is damaged");
    saved.set(list);
    unreadable = false;
  } catch (error) {
    unreadable = (error as { code?: string }).code !== "ENOENT";
    if (unreadable) throw error;
  }
}

async function store(list: Connection[]) {
  if (unreadable) throw new Error(`the saved connections in ${dataFile()} can't be read, and saving would erase them. Repair or move that file, then open the app again.`);
  await mkdir(process.dataDir ?? "", { recursive: true });
  const draft = `${dataFile()}.new`;
  await writeFile(draft, JSON.stringify(list, null, 2));
  await rename(draft, dataFile());
  saved.set(list);
}

const reading = new Map<string, Promise<string | null>>();
/** Requests that start together share one read, so macOS asks once. */
function readOnce(id: string) {
  const current = reading.get(id) ?? loadSecret(id).finally(() => reading.delete(id));
  reading.set(id, current);
  return current;
}

/** A connection with its secret, ready for requests. */
export async function targetOf(id: string): Promise<S3Target> {
  const connection = connectionById(id);
  if (!connection) throw new Error("This connection no longer exists.");
  const secret = secrets.get(id) ?? (await readOnce(id));
  if (!secret) throw new Error("No secret key is saved for this connection. Edit it and enter the secret key again.");
  secrets.set(id, secret);
  return { ...connection, secret };
}

/** Adds a connection, or replaces the one with `id`. A blank secret keeps the saved one. */
export async function saveConnection(input: ConnectionInput, id?: string): Promise<Connection> {
  const { secret, ...fields } = input;
  // What the form does not show stays as it was.
  const connection: Connection = { ...connectionById(id ?? null), ...fields, id: id ?? crypto.randomUUID() };
  // A new secret must be saved even when macOS doesn't let the app read the old one.
  const previous = secret && id ? (secrets.get(id) ?? (await loadSecret(id).catch(() => null))) : null;
  if (secret) await saveSecret(connection.id, secret);
  try {
    await store(id ? saved().map((c) => (c.id === id ? connection : c)) : [...saved(), connection]);
  } catch (error) {
    if (previous) await saveSecret(connection.id, previous);
    else if (secret && !id) await deleteSecret(connection.id);
    throw error;
  }
  if (secret) secrets.set(connection.id, secret);
  // An answer to the old settings must not replace what the new ones find.
  bucketRequests.delete(connection.id);
  bucketLists.update(({ [connection.id]: _, ...rest }) => rest);
  return connection;
}

export const isReadOnly = (id: string | null) => !!connectionById(id)?.readOnly;
export const publicAddressOf = (id: string, bucket: string) => connectionById(id)?.publicUrls?.[bucket];

/** Saves where a bucket is public; null forgets it. */
export async function setPublicAddress(id: string, bucket: string, address: string | null) {
  await store(
    saved().map((connection) => {
      if (connection.id !== id) return connection;
      const { [bucket]: _, ...others } = connection.publicUrls ?? {};
      return { ...connection, publicUrls: address ? { ...others, [bucket]: address } : others };
    }),
  );
}

export async function removeConnection(id: string) {
  await store(saved().filter((c) => c.id !== id));
  secrets.delete(id);
  bucketRequests.delete(id);
  bucketLists.update(({ [id]: _, ...rest }) => rest);
  await deleteSecret(id);
}

/** Checks a connection by listing its buckets and the first one's files. Resolves with the bucket count. */
export async function testConnection(target: S3Target): Promise<number> {
  const list = await listBuckets(target);
  if (list[0]) await listFolder(target, list[0].name, "");
  return list.length;
}

const bucketRequests = new Map<string, number>();
let nextRequest = 1;

export async function loadBuckets(id: string) {
  const request = nextRequest++;
  bucketRequests.set(id, request);
  const put = (value: BucketList) => {
    if (bucketRequests.get(id) === request) bucketLists.update((all) => ({ ...all, [id]: value }));
  };
  const current = bucketLists()[id];
  put({ state: "loading", list: current && "list" in current ? current.list : [] });
  try {
    const list = await listBuckets(await targetOf(id));
    put({ state: "ready", list });
  } catch (error) {
    put({ state: "failed", error: messageOf(error) });
  }
}
