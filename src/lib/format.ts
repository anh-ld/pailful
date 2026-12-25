const UNITS = [["KB", 0], ["MB", 1], ["GB", 2], ["TB", 2]] as const;

/** A size as Finder writes it: decimal units, in the user's own number format. */
export function formatSize(bytes: number) {
  if (bytes < 1000) return count(bytes, "byte");
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const [name, maximumFractionDigits] = UNITS[unit]!;
  return `${value.toLocaleString(undefined, { maximumFractionDigits })} ${name}`;
}

const KINDS: Record<string, string> = {
  "text/plain": "Plain Text",
  "text/markdown": "Markdown Document",
  "text/html": "HTML text",
  "text/css": "CSS",
  "text/csv": "CSV Document",
  "text/javascript": "JavaScript",
  "application/javascript": "JavaScript",
  "application/json": "JSON Document",
  "application/xml": "XML text",
  "text/xml": "XML text",
  "application/pdf": "PDF document",
  "application/zip": "ZIP archive",
  "application/gzip": "gzip archive",
  "application/x-tar": "tar archive",
  "application/octet-stream": "Document",
  "binary/octet-stream": "Document",
  "image/jpeg": "JPEG image",
  "image/svg+xml": "SVG document",
  "audio/mpeg": "MP3 audio",
  "video/mp4": "MPEG-4 movie",
  "video/quicktime": "QuickTime movie",
};
/** A content type as Finder's Kind column would name it, or as it is when it has no such name. */
export function kindOf(contentType: string) {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  const [group, name] = type.split("/");
  if (KINDS[type]) return KINDS[type];
  if (group === "image" && name) return `${name.replace(/^x-/, "").toUpperCase()} image`;
  return contentType;
}

const STEPS: [number, string][] = [
  [60, "minute"],
  [3600, "hour"],
  [86_400, "day"],
  [30 * 86_400, "month"],
  [365 * 86_400, "year"],
];

export function relativeDate(iso: string | null, now = Date.now()) {
  if (!iso) return "—";
  const seconds = (now - Date.parse(iso)) / 1000;
  if (seconds < 60) return "just now";
  const [size, unit] = STEPS.findLast(([step]) => seconds >= step)!;
  const count = Math.floor(seconds / size);
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

const two = (n: number) => String(n).padStart(2, "0");

/** A date as Finder's list writes it: "Today at 14:05", "3 Dec 2026 at 14:05", in the user's own format. */
export function listDate(iso: string | null, now = new Date()) {
  if (!iso) return "--";
  const date = new Date(iso);
  const daysAgo = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = daysAgo === 0 ? "Today" : daysAgo === 1 ? "Yesterday" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
  return `${day} at ${date.toLocaleTimeString(undefined, { timeStyle: "short" })}`;
}

export function fullDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export function formatSpeed(bytesPerSec: number) {
  return `${formatSize(Math.max(0, Math.round(bytesPerSec)))}/s`;
}

export function formatEta(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 1) return "< 1s";
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `${rounded}s`;
  const minutes = Math.floor(rounded / 60);
  if (minutes < 60) return `${minutes}m ${rounded % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export const extensionOf = (key: string) => /\.([a-z0-9]+)$/i.exec(key)?.[1]?.toLowerCase() ?? "";
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
