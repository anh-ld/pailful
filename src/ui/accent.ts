import { accentColor, setTheme } from "nsh";
import theme from "../theme.json";

/** `amount` below 1 darkens. */
export const shade = (hex: string, amount: number) => `#${[1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * amount)).toString(16).padStart(2, "0")).join("")}`;

/** Follows the accent color of System Settings, as Finder's selection and buttons do. Call it in an effect. */
export function followAccent() {
  const accent = accentColor();
  if (!accent) return;
  const colors = { primary: accent, highlight: shade(accent, 0.85) };
  const { light, dark } = theme.cssVars;
  setTheme({ cssVars: { ...theme.cssVars, light: { ...light, ...colors }, dark: { ...dark, ...colors } } });
}
