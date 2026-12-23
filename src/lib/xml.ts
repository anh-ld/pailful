// S3 answers are flat, generated XML, so tag matching is enough; this is not a general XML parser.

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const decode = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name] ?? all;
    return String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec));
  });

export const escapeXml = (text: string) =>
  text.replace(/[<>&"'\u0000-\u001f]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The raw contents of every `tag` element. */
export function blocks(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
}

/** The text of the first `tag` element, or null when missing or empty. */
export function text(xml: string, tag: string): string | null {
  const [first] = blocks(xml, tag);
  return first ? decode(first) : null;
}
