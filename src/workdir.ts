import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/* Every request gets its own folder, so two renders at once never share
 * or overwrite files, and nothing is left behind afterward. */
export const WORK_DIR_PREFIX = "slideshow-";

/* Makes a fresh folder under `root`, runs `work` in it, and removes it
 * whether `work` succeeded or threw. A failed cleanup is logged rather
 * than thrown, so it never hides the error that actually happened. */
export const withWorkDir = async <T>(
  work: (dir: string) => Promise<T>,
  root: string = os.tmpdir(),
): Promise<T> => {
  const dir = await mkdtemp(path.join(root, WORK_DIR_PREFIX));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch((error: unknown) => {
      console.error(`Couldn't remove work folder ${dir}:`, error);
    });
  }
};
