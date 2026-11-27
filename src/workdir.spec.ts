import { existsSync } from "node:fs";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WORK_DIR_PREFIX, withWorkDir } from "./workdir.ts";

describe("withWorkDir", () => {
  // A private root per test, so leftovers are easy to see.
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "workdir-spec-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await chmod(root, 0o755); // in case a test left it read-only
    await rm(root, { recursive: true, force: true });
  });

  it("runs the work in a fresh folder under the root", async () => {
    const seen = await withWorkDir(async (dir) => {
      await writeFile(path.join(dir, "a.txt"), "x");
      return dir;
    }, root);

    expect(path.dirname(seen)).toBe(root);
    expect(path.basename(seen).startsWith(WORK_DIR_PREFIX)).toBe(true);
  });

  it("returns what the work returns and leaves nothing behind", async () => {
    const result = await withWorkDir(async (dir) => {
      await writeFile(path.join(dir, "a.txt"), "x");
      return 42;
    }, root);

    expect(result).toBe(42);
    expect(await readdir(root)).toEqual([]);
  });

  it("removes the folder when the work throws, and rethrows it", async () => {
    let used = "";

    await expect(
      withWorkDir(async (dir) => {
        used = dir;
        await writeFile(path.join(dir, "a.txt"), "x");
        throw new Error("render failed");
      }, root),
    ).rejects.toThrow("render failed");

    expect(existsSync(used)).toBe(false);
  });

  it("gives each call its own folder, even at the same time", async () => {
    const dirs = await Promise.all(
      [1, 2, 3].map(() => withWorkDir((dir) => Promise.resolve(dir), root)),
    );

    expect(new Set(dirs).size).toBe(3);
  });

  it("never lets a failed cleanup hide the work's own error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    // A read-only root: the work folder inside it can't be removed.
    await expect(
      withWorkDir(async () => {
        await chmod(root, 0o555);
        throw new Error("the real problem");
      }, root),
    ).rejects.toThrow("the real problem");

    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/Couldn't remove/);
    await chmod(root, 0o755);
  });
});
