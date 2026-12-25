import { Image } from "nsh";

// The shapes are Lucide's (https://lucide.dev), Copyright (c) Lucide Contributors, ISC License.
const line = (body: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}`;

const ICONS = {
  back: line(`<path d="m15 18-6-6 6-6"/>`),
  forward: line(`<path d="m9 18 6-6-6-6"/>`),
  down: line(`<path d="m6 9 6 6 6-6"/>`),
  up: line(`<path d="m18 15-6-6-6 6"/>`),
  upDown: line(`<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>`),
  plus: line(`<path d="M5 12h14M12 5v14"/>`),
  close: line(`<path d="M18 6 6 18M6 6l12 12"/>`),
  check: line(`<path d="M20 6 9 17l-5-5"/>`),
  more: line(`<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>`),
  refresh: line(`<path d="M21 12a9 9 0 1 1-9-9c2.520 0 4.930 1 6.740 2.740L21 8"/><path d="M21 3v5h-5"/>`),
  retry: line(`<path d="M3 12a9 9 0 1 0 9-9 9.750 9.750 0 0 0-6.740 2.740L3 8"/><path d="M3 3v5h5"/>`),
  search: line(`<path d="m21 21-4.340-4.340"/><circle cx="11" cy="11" r="8"/>`),
  upload: line(`<path d="M12 3v12M17 8l-5-5-5 5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>`),
  download: line(`<path d="M12 15V3M7 10l5 5 5-5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>`),
  copy: line(`<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.100 0-2-.9-2-2V4c0-1.100.9-2 2-2h10c1.100 0 2 .9 2 2"/>`),
  trash: line(`<path d="M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>`),
  info: line(`<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>`),
  warning: line(`<path d="m21.730 18-8-14a2 2 0 0 0-3.480 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.730-3M12 9v4M12 17h.01"/>`),
  link: line(`<path d="M10 13a5 5 0 0 0 7.540.540l3-3a5 5 0 0 0-7.070-7.070l-1.720 1.710"/><path d="M14 11a5 5 0 0 0-7.540-.540l-3 3a5 5 0 0 0 7.070 7.070l1.710-1.710"/>`),
  newFolder: line(`<path d="M12 10v6M9 13h6M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.900a2 2 0 0 1-1.690-.9L9.600 3.900A2 2 0 0 0 7.930 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`),
  panel: line(`<rect width="20" height="16" x="2" y="4" rx="3"/><path d="M14.500 4v16M17.500 8h1.500M17.500 11h1.500M17.500 14h1.500"/>`),
  spinner: line(`<path d="M21 12a9 9 0 1 1-6.219-8.560"/>`),
  bucket: line(`<path d="M22 12H2M5.450 5.110 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.450-6.890A2 2 0 0 0 16.760 4H7.240a2 2 0 0 0-1.790 1.110zM6 16h.01M10 16h.01"/>`),
  folder: line(`<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.900a2 2 0 0 1-1.690-.9L9.600 3.900A2 2 0 0 0 7.930 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>`),
  pin: line(`<path d="M12 17v5"/><path d="M9 10.760a2 2 0 0 1-1.110 1.790l-1.780.9A2 2 0 0 0 5 15.240V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.760a2 2 0 0 0-1.110-1.790l-1.780-.9A2 2 0 0 1 15 10.760V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>`),
  lock: line(`<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>`),
  cloud: line(`<path d="M17.500 19H9a7 7 0 1 1 6.710-9h1.790a4.500 4.500 0 1 1 0 9Z"/>`),
  server: line(`<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01M6 18h.01"/>`),
};

export type IconName = keyof typeof ICONS;
const TONES = {
  default: "tint-foreground",
  muted: "tint-muted-foreground",
  primary: "tint-primary",
  onPrimary: "tint-primary-foreground",
  success: "tint-success",
  destructive: "tint-destructive",
  warning: "tint-warning",
};
export type IconTone = keyof typeof TONES;

export function Icon(props: { name: IconName; tone?: IconTone; small?: boolean; sidebar?: boolean; large?: boolean }) {
  const size = props.small ? "size-3.5" : props.sidebar ? "size-[15px]" : props.large ? "size-[22px]" : "size-[17px]";
  return <Image src={ICONS[props.name]} class={`${size} shrink-0 ${TONES[props.tone ?? "default"]}`} />;
}
