import { join } from "path";
import { sameStorage } from "./s3";
import { encodeKey } from "./sigv4";
import type { Connection } from "./types";

export const baseName = (key: string) => key.replace(/\/+$/, "").split("/").pop() ?? key;

/** The folder a key is in, "" at the top. */
export const parentPrefix = (key: string) => key.slice(0, key.replace(/\/+$/, "").lastIndexOf("/") + 1);

/** Where an object lands under `folder`. Keys come from the bucket, so one like "../x" must not leave it. */
export function localPath(folder: string, relativeKey: string) {
  const parts = relativeKey.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part))) {
    throw new Error(`"${relativeKey}" can't be used as a file name.`);
  }
  return join(folder, ...parts);
}

/** An address typed without its "https://" gets it. */
export const withScheme = (address: string) => (/^[a-z]+:\/\//i.test(address) ? address : `https://${address}`);

/** A bucket's public address as it is saved, or null when the text is not one. */
export function publicAddress(text: string) {
  try {
    const url = new URL(withScheme(text.trim()));
    if (!/^https?:$/.test(url.protocol) || url.search || url.hash || url.username) return null;
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
export const publicUrl = (address: string, key: string) => `${address}/${encodeKey(key)}`;

/** Parses a user-entered folder path or s3:// URI into an optional bucket name and normalized folder prefix. */
export function parseS3Path(raw: string): { bucket?: string; prefix: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { prefix: "" };
  let bucket: string | undefined;
  let rest = trimmed;
  if (/^s3:\/\//i.test(rest)) {
    rest = rest.slice(5);
    const slash = rest.indexOf("/");
    if (slash < 0) {
      bucket = rest.trim() || undefined;
      return { bucket, prefix: "" };
    }
    bucket = rest.slice(0, slash).trim() || undefined;
    rest = rest.slice(slash + 1);
  }
  const clean = rest.replace(/^\/+/, "");
  if (!clean) return { bucket, prefix: "" };
  return { bucket, prefix: clean.endsWith("/") ? clean : `${clean}/` };
}

/** How macOS compares file names by default: `A.txt` and `a.txt` are one file. */
export const pathIdentity = (path: string) => path.normalize("NFC").toLowerCase();

export interface Place {
  connection: Connection;
  bucket: string;
}

/** Why the items can't go to `prefix`, or null when they can. */
export function copyProblem(source: Place, keys: string[], destination: Place, prefix: string): string | null {
  if (source.bucket !== destination.bucket || !sameStorage(source.connection, destination.connection)) return null;
  for (const key of keys) {
    if (key.endsWith("/") && prefix.startsWith(key)) {
      return `The destination is inside "${baseName(key)}", which is being copied. Choose a different folder.`;
    }
    if (parentPrefix(key) === prefix) {
      return `"${baseName(key)}" is already in this folder. Choose a different one.`;
    }
  }
  return null;
}
