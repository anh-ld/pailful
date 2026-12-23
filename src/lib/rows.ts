import { extensionOf } from "./format";
import { baseName } from "./paths";
import type { Listing, ObjectInfo } from "./types";

export type SortKey = "name" | "type" | "storage" | "size" | "modified";
export interface Sort {
  key: SortKey;
  direction: "ascending" | "descending";
}

/** One line of the object table: a folder, a file, or a note under an open folder. */
export type Row =
  | { kind: "folder"; key: string; depth: number; open: boolean }
  | { kind: "file"; key: string; depth: number; file: ObjectInfo }
  | { kind: "note"; key: string; depth: number; text: string };

export type Level = { state: "loading" | "ready"; listing: Listing | null } | { state: "failed"; listing: Listing | null; error: string };

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

interface Named {
  file: ObjectInfo;
  name: string;
}
function compareFiles({ file: a, name: nameA }: Named, { file: b, name: nameB }: Named, { key, direction }: Sort) {
  const order =
    key === "size"
      ? a.size - b.size
      : key === "modified"
        ? Date.parse(a.lastModified ?? "1970-01-01") - Date.parse(b.lastModified ?? "1970-01-01")
        : key === "type"
          ? names.compare(extensionOf(a.key), extensionOf(b.key))
          : key === "storage"
            ? names.compare(a.storageClass ?? "", b.storageClass ?? "")
            : names.compare(nameA, nameB);
  return direction === "ascending" ? order : -order;
}

/** The visible lines: folders first, each open one followed by its content. A folder stays while anything in it matches. */
export function buildRows(levels: Record<string, Level>, expanded: Set<string>, prefix: string, sort: Sort, filter: string): Row[] {
  const query = filter.trim().toLowerCase();
  const matches = (key: string) => baseName(key).toLowerCase().includes(query);

  const linesOf = (level: string, depth: number): Row[] => {
    const listing = levels[level]?.listing;
    if (!listing) return [];
    const rows: Row[] = [];
    const folders = [...listing.folders].sort((a, b) => names.compare(baseName(a), baseName(b)));
    if (sort.key === "name" && sort.direction === "descending") folders.reverse();
    for (const key of folders) {
      const open = expanded.has(key);
      const inside = open ? linesOf(key, depth + 1) : [];
      if (query && !matches(key) && !inside.some((row) => row.kind !== "note")) continue;
      rows.push({ kind: "folder", key, depth, open });
      // One by one: a call takes only so many arguments.
      for (const row of inside) rows.push(row);
      if (open && !inside.length) {
        const child = levels[key];
        const text = child?.state === "failed" ? child.error : child?.state !== "ready" ? "Loading…" : query ? "No matches" : "Empty folder";
        rows.push({ kind: "note", key: `${key}\n`, depth: depth + 1, text });
      }
    }
    const files = listing.files
      .map((file) => ({ file, name: baseName(file.key) }))
      .filter(({ name }) => !query || name.toLowerCase().includes(query))
      .sort((a, b) => compareFiles(a, b, sort));
    for (const { file } of files) rows.push({ kind: "file", key: file.key, depth, file });
    return rows;
  };
  return linesOf(prefix, 0);
}

/** Adds keys. A folder stands for everything in it, so it never stays selected together with its own content; among the added keys, the folder wins. */
export function withSelected(selection: Set<string>, added: string[]) {
  const foldersOf = (key: string) => {
    const folders: string[] = [];
    for (let i = key.indexOf("/"); i >= 0 && i < key.length - 1; i = key.indexOf("/", i + 1)) folders.push(key.slice(0, i + 1));
    return folders;
  };
  const incoming = new Set(added);
  const isInside = (key: string) => foldersOf(key).some((folder) => incoming.has(folder));
  const outer = added.filter((key) => !isInside(key));
  const parents = new Set(outer.flatMap(foldersOf));
  return new Set([...[...selection].filter((key) => !isInside(key) && !parents.has(key)), ...outer]);
}

/** What the rows of `keys` weigh together, or null while the size of a folder among them is not known. */
export function totalSize(rows: Row[], keys: Set<string>, folderSize: (key: string) => number | "loading" | undefined) {
  let total = 0;
  for (const row of rows) {
    if (row.kind === "note" || !keys.has(row.key)) continue;
    const size = row.kind === "file" ? row.file.size : folderSize(row.key);
    if (typeof size !== "number") return null;
    total += size;
  }
  return keys.size ? total : null;
}
