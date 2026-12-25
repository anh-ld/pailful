import { extensionOf } from "./format";

const TYPES: Record<string, string> = {
  avif: "image/avif", bmp: "image/bmp", gif: "image/gif", heic: "image/heic", ico: "image/x-icon", jpeg: "image/jpeg", jpg: "image/jpeg",
  png: "image/png", svg: "image/svg+xml", tif: "image/tiff", tiff: "image/tiff", webp: "image/webp",
  css: "text/css", csv: "text/csv", htm: "text/html", html: "text/html", ics: "text/calendar", js: "text/javascript", log: "text/plain",
  md: "text/markdown", mjs: "text/javascript", tsv: "text/tab-separated-values", txt: "text/plain",
  json: "application/json", map: "application/json", pdf: "application/pdf", rtf: "application/rtf", wasm: "application/wasm", xml: "application/xml",
  yaml: "application/yaml", yml: "application/yaml",
  "7z": "application/x-7z-compressed", bz2: "application/x-bzip2", gz: "application/gzip", rar: "application/vnd.rar", tar: "application/x-tar", tgz: "application/gzip", zip: "application/zip",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", epub: "application/epub+zip",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  aac: "audio/aac", flac: "audio/flac", m4a: "audio/mp4", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav",
  m4v: "video/mp4", mov: "video/quicktime", mp4: "video/mp4", mpeg: "video/mpeg", webm: "video/webm",
  otf: "font/otf", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2",
};

/** The content type inferred from the file name's extension, or null when unknown. */
export const inferredType = (key: string): string | null => TYPES[extensionOf(key)] ?? null;

/** The header that tells browsers what an uploaded file is; none for a name that doesn't say, so the server picks its default. */
export function typeHeader(key: string): Record<string, string> {
  const type = inferredType(key);
  return type ? { "content-type": type } : {};
}
