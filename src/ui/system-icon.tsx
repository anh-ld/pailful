import { accentColor, Image } from "nsh";
import { shade } from "./accent";

const svg = (body: string) =>
  `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}`;
const fade = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

// macOS 26 colors its folders with the accent, so a file of its own can't be shown.
const folder = (accent: string) =>
  svg(
    `<defs>${fade("b", shade(accent, 0.92), shade(accent, 0.74))}${fade("f", shade(accent, 1.12), shade(accent, 0.9))}</defs>` +
      `<path d="M3 14.500A5.500 5.500 0 0 1 8.500 9h12.200c1.500 0 2.900.5 4 1.500l2.300 2c1.100 1 2.500 1.500 4 1.500h24.500a5.500 5.500 0 0 1 5.500 5.500V34H3z" fill="url(#b)"/>` +
      `<rect x="3" y="19" width="58" height="37" rx="5.500" fill="${shade(accent, 1.12)}"/><rect x="3" y="19" width="58" height="37" rx="5.500" fill="#fff" fill-opacity=".35"/><rect x="3" y="20" width="58" height="36" rx="5.500" fill="url(#f)"/>`,
  );

const page = (mark: string) =>
  svg(
    `<defs>${fade("p", "#ffffff", "#eeeef1")}${fade("c", "#ffffff", "#d9d9de")}</defs>` +
      `<path d="M12 7.500A4.500 4.500 0 0 1 16.500 3H38l15 15v38.500a4.500 4.500 0 0 1-4.500 4.500h-32a4.500 4.500 0 0 1-4.500-4.500z" fill="url(#p)" stroke="#000" stroke-opacity=".3" stroke-width=".9"/>` +
      `<path d="M38 3v10.500a4.500 4.500 0 0 0 4.500 4.500H53z" fill="url(#c)" stroke="#000" stroke-opacity=".3" stroke-width=".9"/>${mark}`,
  );
const PAGES = {
  text: page(`<path d="M20 26h25M20 32h25M20 38h21M20 44h25M20 50h15" stroke="#a3a3aa" stroke-width="1.700"/>`),
  image: page(`<g transform="translate(18.500 25) scale(1.150)" stroke="#96969e" stroke-width="1.700"><rect width="18" height="18" x="3" y="3" rx="2.500"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></g>`),
  video: page(`<circle cx="32.500" cy="39" r="12" fill="#5e5ce6"/><path d="M29.500 33.800v10.400l8.500-5.200z" fill="#fff" stroke="#fff" stroke-width="1.500"/>`),
  audio: page(`<g transform="translate(18.500 25) scale(1.150)" stroke="#ff2d55" stroke-width="1.900"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></g>`),
  pdf: page(
    `<rect x="6" y="24" width="38" height="17" rx="2.500" fill="#e0301e"/><path d="M12.500 37v-9H16a2.750 2.750 0 0 1 0 5.500h-3.500M22 28v9h2.500a4.500 4.500 0 0 0 0-9zM39 28h-5.500v9M33.500 32.600h4.500" stroke="#fff" stroke-width="1.900"/><path d="M20 47.500h25M20 53h17" stroke="#a3a3aa" stroke-width="1.700"/>`,
  ),
  other: page(""),
};
const BUCKET = "file:///System/Library/Extensions/IOStorageFamily.kext/Contents/Resources/Internal.icns";

export type PageKind = keyof typeof PAGES;

/** The icons of a Finder window's list and paths. */
export function SystemIcon(props: { name: "folder" | "bucket" | PageKind; class?: string }) {
  const source = () => (props.name === "folder" ? folder(accentColor() ?? "#007aff") : props.name === "bucket" ? BUCKET : PAGES[props.name]);
  return <Image src={source()} class={`shrink-0 object-contain ${props.class ?? "size-4"}`} />;
}
