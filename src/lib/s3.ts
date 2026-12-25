import { createHash } from "crypto";
import { retrying } from "./async";
import { encode, encodeKey, presignGet, sha256Hex, signHeaders, UNSIGNED, type SignedRequest } from "./sigv4";
import type { BucketInfo, Connection, Listing, ObjectInfo, ObjectMetadata, S3Target } from "./types";
import { blocks, escapeXml, text } from "./xml";

/** The most bytes one PUT or one CopyObject takes. */
export const MAX_SINGLE_PUT = 5 * 1024 ** 3;
const DELETE_BATCH = 500;
/** How long a request may take. The server can need minutes for a copy or to join parts, and a slow line to send one. */
const TIME_LIMIT = 2 * 60_000;
const LONG_TIME_LIMIT = 15 * 60_000;

export class S3Error extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(code === message ? code : `${code}: ${message}`);
    this.name = "S3Error";
  }
}

/** Whether the same request can work a little later. `fetch` throws a TypeError when the network fails. */
export const isTemporary = (error: unknown) =>
  error instanceof S3Error
    ? error.status >= 500 || error.status === 429 || ["Network", "RequestTimeout", "InternalError", "SlowDown"].includes(error.code)
    : error instanceof TypeError;

export interface RequestOptions {
  method?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
}

export const storageOf = (c: Connection) => (c.endpoint ? new URL(c.endpoint).href.replace(/\/+$/, "").toLowerCase() : "aws");
/** Whether two connections reach the same storage, whatever their keys: a move between them could delete its own copy. */
export const sameStorage = (a: Connection, b: Connection) => a.id === b.id || storageOf(a) === storageOf(b);

/** Splits a connection's address into an origin and the path before the key. */
function address(target: S3Target, bucket: string) {
  if (target.provider === "aws" && !target.endpoint) {
    const host = `s3.${target.region}.amazonaws.com`;
    // A dot in the bucket name breaks the wildcard TLS certificate, so those stay path-style.
    if (!bucket) return { origin: `https://${host}`, base: "" };
    if (target.pathStyle === true || bucket.includes(".")) return { origin: `https://${host}`, base: `/${encode(bucket)}` };
    return { origin: `https://${bucket}.${host}`, base: "" };
  }
  if (!target.endpoint) throw new S3Error("MissingEndpoint", "This connection has no endpoint.");
  const url = new URL(target.endpoint);
  const base = url.pathname.replace(/\/+$/, "");
  if (target.pathStyle === false && bucket && !bucket.includes(".")) {
    return { origin: `${url.protocol}//${encode(bucket)}.${url.host}`, base };
  }
  return { origin: `${url.protocol}//${url.host}`, base: bucket ? `${base}/${encode(bucket)}` : base };
}

const md5Base64 = (data: string) => createHash("md5").update(data).digest("base64");

const signing = (target: S3Target) => ({
  accessKeyId: target.accessKeyId,
  secret: target.secret,
  region: target.provider === "r2" || (target.provider === "tigris" && (!target.region || target.region === "auto")) ? "auto" : target.region,
});

/** Both ways to send a request come through here, so nothing gets past a read-only connection. */
function checkAllowed(target: S3Target, method = "GET") {
  if (target.readOnly && method !== "GET" && method !== "HEAD") throw new S3Error("ReadOnly", `“${target.name}” is read-only.`);
}

/** A signed request for curl to send; its body is not covered by the signature. */
export function signedRequest(
  target: S3Target,
  bucket: string,
  key: string,
  options: Pick<RequestOptions, "method" | "query" | "headers"> = {},
): SignedRequest {
  checkAllowed(target, options.method);
  const { origin, base } = address(target, bucket);
  return signHeaders(signing(target), {
    method: options.method ?? "GET",
    origin,
    path: `${base}/${encodeKey(key)}`,
    query: options.query,
    headers: options.headers,
    payloadHash: UNSIGNED,
  });
}

/** Turns an S3 error answer into an S3Error. HEAD answers have no body, so the status decides. */
export function errorFrom(status: number, body: string): S3Error {
  const code = text(body, "Code");
  if (code) return new S3Error(code, text(body, "Message") ?? code, status);
  if (status === 403) return new S3Error("AccessDenied", "Access denied", status);
  if (status === 404) return new S3Error("NotFound", "Not found", status);
  return new S3Error(`HTTP${status}`, `The server answered with status ${status}.`, status);
}

// Every request can be sent twice without harm. The user may be watching, so the waits are short.
const quickly = <T>(work: () => Promise<T>, signal?: AbortSignal) => retrying(work, isTemporary, signal, [500, 2000]);

async function request(target: S3Target, bucket: string, key: string, options: RequestOptions = {}): Promise<Response> {
  checkAllowed(target, options.method);
  const { origin, base } = address(target, bucket);
  const { url, headers } = signHeaders(signing(target), {
    method: options.method ?? "GET",
    origin,
    path: `${base}/${encodeKey(key)}`,
    query: options.query,
    headers: options.headers,
    payloadHash: sha256Hex(options.body ?? ""),
  });
  const limit = AbortSignal.timeout(options.method === "PUT" || options.query?.uploadId ? LONG_TIME_LIMIT : TIME_LIMIT);
  const response = await fetch(url, {
    method: options.method ?? "GET",
    // A compressed answer can come without the size. Not signed: proxies change this header.
    headers: options.method === "HEAD" ? { ...headers, "accept-encoding": "identity" } : headers,
    body: options.body as BodyInit | undefined,
    signal: options.signal ? AbortSignal.any([limit, options.signal]) : limit,
  });
  if (!response.ok) throw errorFrom(response.status, await response.text());
  return response;
}

const send = (...args: Parameters<typeof request>) => quickly(() => request(...args), args[3]?.signal);

/** Resolves with the whole answer. Some calls answer 200 and still carry an error (copy, complete multipart, delete). */
const sendForXml = (...args: Parameters<typeof request>) =>
  quickly(async () => {
    const response = await request(...args);
    const body = await response.text();
    if (/<Error[\s>]/.test(body) && !/<DeleteResult[\s>]/.test(body)) throw errorFrom(response.status, body);
    return body;
  }, args[3]?.signal);

export function parseBucketFilter(filter: string | null): string[] | null {
  const names = (filter ?? "").split(/[\s,;]+/).filter(Boolean);
  return names.length ? [...new Set(names)] : null;
}

export async function listBuckets(target: S3Target, signal?: AbortSignal): Promise<BucketInfo[]> {
  const named = parseBucketFilter(target.bucketFilter);
  if (named) return named.map((name) => ({ name, createdAt: null }));
  const body = await sendForXml(target, "", "", { signal });
  return blocks(body, "Bucket").map((b) => ({ name: text(b, "Name") ?? "", createdAt: text(b, "CreationDate") }));
}

export interface ListPage {
  folders: string[];
  files: ObjectInfo[];
  next: string | null;
}

export function parseListPage(body: string): ListPage {
  return {
    folders: blocks(body, "CommonPrefixes").flatMap((b) => text(b, "Prefix") ?? []),
    files: blocks(body, "Contents").map((b) => ({
      key: text(b, "Key") ?? "",
      size: Number(text(b, "Size") ?? 0),
      lastModified: text(b, "LastModified"),
      storageClass: text(b, "StorageClass"),
    })),
    next: text(body, "IsTruncated") === "true" ? text(body, "NextContinuationToken") : null,
  };
}

async function listPages(
  target: S3Target,
  bucket: string,
  prefix: string,
  delimiter: string,
  signal?: AbortSignal,
): Promise<Listing> {
  const folders: string[] = [];
  const files: ObjectInfo[] = [];
  let token: string | null = null;
  do {
    const query: Record<string, string> = { "list-type": "2", prefix };
    if (delimiter) query.delimiter = delimiter;
    if (token) query["continuation-token"] = token;
    const page = parseListPage(await sendForXml(target, bucket, "", { query, signal }));
    for (const folder of page.folders) folders.push(folder);
    for (const file of page.files) files.push(file);
    token = page.next;
  } while (token);
  // Copies, moves and deletes act on these keys, and the user only agreed to this folder.
  const stray = [...folders, ...files.map(({ key }) => key)].find((key) => !key.startsWith(prefix));
  if (stray !== undefined) throw new S3Error("InvalidResponse", `The server listed "${stray}", which is not in "${prefix}".`);
  return { folders, files };
}

/** Some providers return "folder/" placeholders as objects: show them as folders, and hide the open folder's own. */
export function normalizeListing(listing: Listing, prefix: string): Listing {
  const folders = new Set(listing.folders.filter((key) => key !== prefix));
  const files = listing.files.filter((file) => {
    if (!file.key || file.key === prefix) return false;
    if (!file.key.endsWith("/")) return true;
    folders.add(file.key);
    return false;
  });
  return { folders: [...folders], files };
}

/** One folder level, every page of it. */
export async function listFolder(target: S3Target, bucket: string, prefix: string, signal?: AbortSignal) {
  return normalizeListing(await listPages(target, bucket, prefix, "/", signal), prefix);
}

/** Every object under a prefix, folder placeholders included. */
export async function listAll(target: S3Target, bucket: string, prefix: string, signal?: AbortSignal) {
  return (await listPages(target, bucket, prefix, "", signal)).files;
}

export async function headObject(
  target: S3Target,
  bucket: string,
  key: string,
  signal?: AbortSignal,
): Promise<ObjectMetadata> {
  const { headers } = await send(target, bucket, key, { method: "HEAD", signal });
  const size = headers.get("content-length");
  // Taken for 0, a move would write an empty copy and delete the original.
  if (size === null) throw new S3Error("NoSize", `The server didn't say how large "${key}" is.`);
  const metadata: Record<string, string> = {};
  headers.forEach((value, name) => {
    if (name.toLowerCase().startsWith("x-amz-meta-")) metadata[name.slice("x-amz-meta-".length)] = value;
  });
  return {
    size: Number(size),
    lastModified: headers.get("last-modified"),
    etag: headers.get("etag")?.replace(/"/g, "") ?? null,
    storageClass: headers.get("x-amz-storage-class"),
    contentType: headers.get("content-type"),
    cacheControl: headers.get("cache-control"),
    contentDisposition: headers.get("content-disposition"),
    contentEncoding: headers.get("content-encoding"),
    contentLanguage: headers.get("content-language"),
    expires: headers.get("expires"),
    metadata,
  };
}

export async function exists(target: S3Target, bucket: string, key: string): Promise<boolean> {
  if (key.endsWith("/")) {
    const query = { "list-type": "2", prefix: key, "max-keys": "1" };
    return parseListPage(await sendForXml(target, bucket, "", { query })).files.length > 0;
  }
  try {
    await send(target, bucket, key, { method: "HEAD" });
    return true;
  } catch (error) {
    if (error instanceof S3Error && error.status === 404) return false;
    throw error;
  }
}

export async function putObject(
  target: S3Target,
  bucket: string,
  key: string,
  body: Uint8Array,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  await send(target, bucket, key, { method: "PUT", body, headers, signal });
}

export const createFolder = (target: S3Target, bucket: string, key: string) =>
  putObject(target, bucket, key.endsWith("/") ? key : `${key}/`, new Uint8Array(0));

export async function copyObject(
  target: S3Target,
  source: { bucket: string; key: string },
  destination: { bucket: string; key: string },
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  await sendForXml(target, destination.bucket, destination.key, {
    method: "PUT",
    headers: { ...headers, "x-amz-copy-source": `/${encode(source.bucket)}/${encodeKey(source.key)}` },
    signal,
  });
}

/** Deletes keys in batches; `onProgress` gets how many are gone. Throws when the server kept any. */
export async function deleteObjects(
  target: S3Target,
  bucket: string,
  keys: string[],
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
) {
  for (let i = 0; i < keys.length; i += DELETE_BATCH) {
    const batch = keys.slice(i, i + DELETE_BATCH);
    const objects = batch.map((key) => `<Object><Key>${escapeXml(key)}</Key></Object>`).join("");
    const body = `<Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${objects}<Quiet>true</Quiet></Delete>`;
    const answer = await sendForXml(target, bucket, "", {
      method: "POST",
      query: { delete: "" },
      headers: { "content-type": "application/xml", "content-md5": md5Base64(body) },
      body,
      signal,
    });
    const failed = blocks(answer, "Error");
    if (failed.length) {
      const [first] = failed as [string];
      const why = text(first, "Message") ?? text(first, "Code") ?? "unknown error";
      throw new S3Error("DeleteFailed", `${failed.length} of ${batch.length} objects were not deleted: ${why}`);
    }
    onProgress?.(i + batch.length);
  }
}

/** What an object is now: a source that changed after its copy began must not be deleted. */
export const versionOf = (object: { etag?: string | null; lastModified: string | null; size: number }) => `${object.etag} ${object.lastModified} ${object.size}`;

/** A link to an object for `expires` seconds (default 1 hour). With `contentType` the server must send it as that type, whatever it was uploaded as. */
export function presignedUrl(target: S3Target, bucket: string, key: string, contentType?: string, expires = 3600) {
  const { origin, base } = address(target, bucket);
  return presignGet(signing(target), origin, `${base}/${encodeKey(key)}`, expires, contentType ? { "response-content-type": contentType } : {});
}

/** The first `maxBytes` of an object that has `size` bytes. */
export async function readStart(target: S3Target, bucket: string, key: string, size: number, maxBytes: number, signal?: AbortSignal) {
  // An empty object has no valid range.
  if (!size) return { bytes: new Uint8Array(0), complete: true };
  const headers = { range: `bytes=0-${Math.min(size, maxBytes) - 1}` };
  const bytes = new Uint8Array(await (await send(target, bucket, key, { headers, signal })).arrayBuffer());
  return { bytes, complete: size <= maxBytes };
}

/** Content headers as S3 takes them; a CopyObject that replaces metadata drops whatever is left out. */
export function metadataHeaders(meta: ObjectMetadata): Record<string, string> {
  const headers: Record<string, string | null> = {
    "content-type": meta.contentType,
    "cache-control": meta.cacheControl,
    "content-disposition": meta.contentDisposition,
    "content-encoding": meta.contentEncoding,
    "content-language": meta.contentLanguage,
    expires: meta.expires,
    "x-amz-storage-class": meta.storageClass,
  };
  for (const [name, value] of Object.entries(meta.metadata)) headers[`x-amz-meta-${name.toLowerCase()}`] = value;
  return Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => !!entry[1]));
}

export async function updateMetadata(target: S3Target, bucket: string, key: string, meta: ObjectMetadata) {
  await copyObject(target, { bucket, key }, { bucket, key }, {
    ...metadataHeaders(meta),
    "x-amz-metadata-directive": "REPLACE",
  });
}

export async function createMultipart(
  target: S3Target,
  bucket: string,
  key: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
) {
  const body = await sendForXml(target, bucket, key, { method: "POST", query: { uploads: "" }, headers, signal });
  const id = text(body, "UploadId");
  if (!id) throw new S3Error("InvalidResponse", "The server did not start the upload.");
  return id;
}

export async function uploadPart(
  target: S3Target,
  bucket: string,
  key: string,
  uploadId: string,
  partNumber: number,
  body: Uint8Array,
  signal?: AbortSignal,
) {
  const query = { partNumber: String(partNumber), uploadId };
  const response = await send(target, bucket, key, { method: "PUT", query, body, signal });
  return response.headers.get("etag") ?? "";
}

export async function completeMultipart(
  target: S3Target,
  bucket: string,
  key: string,
  uploadId: string,
  etags: string[],
  signal?: AbortSignal,
) {
  const parts = etags
    .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`)
    .join("");
  const body = `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${parts}</CompleteMultipartUpload>`;
  await sendForXml(target, bucket, key, { method: "POST", query: { uploadId }, body, signal });
}

export async function createBucket(target: S3Target, bucket: string) {
  const needsRegion = target.provider === "aws" && target.region && target.region !== "us-east-1";
  const body = needsRegion
    ? `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${escapeXml(target.region)}</LocationConstraint></CreateBucketConfiguration>`
    : undefined;
  await send(target, bucket, "", {
    method: "PUT",
    headers: body ? { "content-type": "application/xml" } : undefined,
    body,
  });
}

export async function deleteBucket(target: S3Target, bucket: string) {
  await send(target, bucket, "", { method: "DELETE" });
}

export interface MultipartUploadInfo {
  key: string;
  uploadId: string;
  initiated: string | null;
}

export function parseMultipartUploadsPage(body: string): {
  uploads: MultipartUploadInfo[];
  truncated: boolean;
  nextKeyMarker: string | null;
  nextUploadIdMarker: string | null;
} {
  return {
    uploads: blocks(body, "Upload").map((b) => ({
      key: text(b, "Key") ?? "",
      uploadId: text(b, "UploadId") ?? "",
      initiated: text(b, "Initiated"),
    })),
    truncated: text(body, "IsTruncated") === "true",
    nextKeyMarker: text(body, "NextKeyMarker"),
    nextUploadIdMarker: text(body, "NextUploadIdMarker"),
  };
}

export async function listMultipartUploads(target: S3Target, bucket: string, signal?: AbortSignal): Promise<MultipartUploadInfo[]> {
  const all: MultipartUploadInfo[] = [];
  let keyMarker: string | null = null;
  let uploadIdMarker: string | null = null;
  do {
    const query: Record<string, string> = { uploads: "" };
    if (keyMarker) query["key-marker"] = keyMarker;
    if (uploadIdMarker) query["upload-id-marker"] = uploadIdMarker;
    const page = parseMultipartUploadsPage(await sendForXml(target, bucket, "", { query, signal }));
    for (const upload of page.uploads) all.push(upload);
    if (!page.truncated) break;
    keyMarker = page.nextKeyMarker;
    uploadIdMarker = page.nextUploadIdMarker;
  } while (keyMarker || uploadIdMarker);
  return all;
}

export async function abortMultipart(target: S3Target, bucket: string, key: string, uploadId: string) {
  await send(target, bucket, key, { method: "DELETE", query: { uploadId } });
}
