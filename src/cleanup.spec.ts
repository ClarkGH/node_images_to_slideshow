import { existsSync } from "node:fs";
import {
  chmod, mkdir, mkdtemp, readdir, rm, writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  removeJob, startSweeper, sweepExpired, wipeOrphans,
} from "./cleanup.ts";
import { fail, finish, type Job, newJob, startRendering } from "./job.ts";
import { jobPaths } from "./paths.ts";
import { createMemoryStore, type JobStore } from "./store.ts";

const ID = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}` +
  `-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`;
const TTL = 1000;

describe("cleanup", () => {
  let jobsDir: string;
  let store: JobStore;

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "cleanup-spec-"));
    store = createMemoryStore();
  });

  afterEach(async () => {
    await chmod(jobsDir, 0o755).catch(() => undefined);
    await rm(jobsDir, { recursive: true, force: true });
  });

  /* A stored job with a folder and a file in it, like a real one. */
  const seed = async (job: Job) => {
    await store.create(job);
    const { dir, video } = jobPaths(jobsDir, job.id);
    await mkdir(dir, { recursive: true });
    await writeFile(video, "mp4");
  };
  const gone = async (id: string) =>
    !existsSync(jobPaths(jobsDir, id).dir) && (await store.get(id)) === null;

  describe("removeJob", () => {
    it("deletes the folder and the record", async () => {
      await seed(newJob(ID(1), 1, 0));

      await removeJob(store, jobsDir, ID(1));

      expect(await gone(ID(1))).toBe(true);
    });

    it("is fine when there's nothing to delete", async () => {
      await expect(removeJob(store, jobsDir, ID(1))).resolves.toBeUndefined();
    });
  });

  describe("sweepExpired", () => {
    beforeEach(async () => {
      const rendering = startRendering(newJob(ID(3), 1, 0), 0);
      await seed(newJob(ID(2), 1, 0)); // queued: never expires
      await seed(rendering); // rendering: never expires
      await seed(finish(startRendering(newJob(ID(4), 1, 0), 0), 0, TTL));
      await seed(fail(startRendering(newJob(ID(5), 1, 0), 0),
        "render_failed", 0, TTL));
      await seed(finish(startRendering(newJob(ID(6), 1, 0), 0), 5000, TTL));
    });

    it("removes jobs past their expiry, files and all", async () => {
      const removed = await sweepExpired({ store, jobsDir,
        now: () => 2000 });

      expect(removed.sort()).toEqual([ID(4), ID(5)]);
      expect(await gone(ID(4))).toBe(true);
      expect(await gone(ID(5))).toBe(true);
    });

    it("never touches waiting or rendering jobs, or ones still in time",
      async () => {
        await sweepExpired({ store, jobsDir, now: () => 2000 });

        for (const id of [ID(2), ID(3), ID(6)]) {
          expect(await store.get(id)).not.toBeNull();
          expect(existsSync(jobPaths(jobsDir, id).video)).toBe(true);
        }
      });

    it("keeps the record when the folder can't go, and retries later",
      async () => {
        const log = vi.fn();
        await chmod(jobsDir, 0o555); // nothing inside can be deleted

        const first = await sweepExpired({ store, jobsDir,
          now: () => 2000, log });

        expect(first).toEqual([]);
        expect(await store.get(ID(4))).not.toBeNull();
        expect(log).toHaveBeenCalledWith(
          expect.stringContaining("will retry"), expect.anything());

        await chmod(jobsDir, 0o755);
        const second = await sweepExpired({ store, jobsDir,
          now: () => 2000, log });
        expect(second.sort()).toEqual([ID(4), ID(5)]);
      });
  });

  describe("startSweeper", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("sweeps on its interval until stopped", async () => {
      vi.useFakeTimers();
      await seed(finish(startRendering(newJob(ID(7), 1, 0), 0), 0, TTL));
      const sweeper = startSweeper({ store, jobsDir, now: () => 2000 }, 100);

      await vi.advanceTimersByTimeAsync(99);
      expect(await store.get(ID(7))).not.toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(async () => {
        expect(await store.get(ID(7))).toBeNull();
      });

      sweeper.stop();
      await seed(finish(startRendering(newJob(ID(8), 1, 0), 0), 0, TTL));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await store.get(ID(8))).not.toBeNull();
    });
  });

  describe("wipeOrphans", () => {
    it("removes job folders from an earlier run", async () => {
      await mkdir(path.join(jobsDir, ID(1), "frames"), { recursive: true });
      await mkdir(path.join(jobsDir, ID(2)));

      const removed = await wipeOrphans(jobsDir);

      expect(removed.sort()).toEqual([ID(1), ID(2)]);
      expect(await readdir(jobsDir)).toEqual([]);
    });

    it("leaves everything that isn't a job folder alone", async () => {
      const keep = [
        "notes.txt", // a file
        "keep-me", // a folder with another name
        "3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B", // uppercase: not our id
      ];
      await writeFile(path.join(jobsDir, keep[0] ?? ""), "mine");
      await mkdir(path.join(jobsDir, keep[1] ?? ""));
      await mkdir(path.join(jobsDir, keep[2] ?? ""));
      // A file named like a job id isn't a job folder either.
      await writeFile(path.join(jobsDir, ID(9)), "a file");

      expect(await wipeOrphans(jobsDir)).toEqual([]);
      expect((await readdir(jobsDir)).sort())
        .toEqual([...keep, ID(9)].sort());
    });

    it("is fine when the folder doesn't exist yet", async () => {
      expect(await wipeOrphans(path.join(jobsDir, "missing"))).toEqual([]);
    });
  });
});
