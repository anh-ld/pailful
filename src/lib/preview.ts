import { extensionOf } from "./format";

export const PREVIEW_MAX_BYTES = 4 * 1024 ** 2;
export type PreviewKind = "image" | "text" | "audio" | "video" | "pdf" | "other";

const EXTENSIONS: [PreviewKind, Set<string>][] = [
  ["image", new Set("png jpg jpeg gif webp svg bmp ico".split(" "))],
  ["pdf", new Set(["pdf"])],
  ["audio", new Set("mp3 wav ogg flac m4a".split(" "))],
  ["video", new Set("mp4 webm mov m4v".split(" "))],
  [
    "text",
    new Set(
      "txt md json csv tsv log yaml yml toml xml html htm css scss js mjs cjs ts tsx jsx rs py go rb java c cc cpp h hpp sh bash zsh ini env sql graphql lock".split(" "),
    ),
  ],
];

export function previewKind(key: string, contentType: string | null): PreviewKind {
  const extension = extensionOf(key);
  const type = contentType ?? "";
  const matches = ([kind, extensions]: [PreviewKind, Set<string>]) =>
    extensions.has(extension) || (kind === "pdf" ? type === "application/pdf" : type.startsWith(`${kind}/`));
  return EXTENSIONS.find(matches)?.[0] ?? "other";
}

/** Pretty-prints valid JSON, returning null when the text is not valid JSON. */
export function formatJsonPreview(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

/** Lightweight RFC-4180-aware CSV/TSV parser, capped at `maxRows` for fast previews. */
export function parseDelimited(text: string, delimiter: "," | "\t", maxRows = 200): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows) return rows;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
