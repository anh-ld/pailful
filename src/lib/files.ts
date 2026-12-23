import { lstat, readdir } from "fs/promises";
import { baseName } from "./paths";

/** Something to upload: a file on disk, or one the open dialog gave as bytes. */
export type UploadSource = { path: string } | { file: File };
export interface UploadItem {
  source: UploadSource;
  /** The key under the open folder. */
  relativeKey: string;
}

/** Every file in the dropped files and folders, keyed from each one's own name. Links are skipped, as they can loop. */
export async function filesUnder(paths: string[]): Promise<UploadItem[]> {
  const items: UploadItem[] = [];
  const walk = async (path: string, relativeKey: string) => {
    const info = await lstat(path);
    if (info.isFile()) items.push({ source: { path }, relativeKey });
    if (!info.isDirectory()) return;
    const entries = await readdir(path, { withFileTypes: true }).catch((error) => {
      if (error instanceof RangeError) throw new Error(`the folder "${baseName(path)}" holds more than 10,000 items, the most that can be read at once. Split it into smaller folders.`);
      throw error;
    });
    for (const entry of entries) {
      await walk(`${path}/${entry.name}`, `${relativeKey}/${entry.name}`);
    }
  };
  for (const path of paths) await walk(path.replace(/\/+$/, ""), baseName(path));
  return items;
}
