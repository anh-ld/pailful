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
