/* Nothing is kept: a job and its files are deleted when it expires, when
 * its video has been downloaded, and (from an earlier run) at startup. */
import { readdir, rm } from "node:fs/promises";
import path from "node:path";

import { isExpired, isJobId } from "./job.ts";
import { jobPaths } from "./paths.ts";
import { type JobStore } from "./store.ts";

/* How often the sweeper looks for expired jobs. */
export const SWEEP_INTERVAL_MS = 60_000;

/* The folder first, then the record: if the folder can't be deleted the
 * record stays, so the next sweep tries again rather than leaving files
 * nobody knows about. */
export const removeJob = async (
  store: JobStore,
  jobsDir: string,
  id: string,
): Promise<void> => {
  await rm(jobPaths(jobsDir, id).dir, { recursive: true, force: true });
  await store.delete(id);
};

export type SweepDeps = {
  store: JobStore;
  jobsDir: string;
  now?: () => number;
  log?: (...args: unknown[]) => void;
};

/* Removes every expired job. Queued and rendering jobs never expire, so
 * a render in progress is never swept. Returns the ids removed. */
export const sweepExpired = async ({
  store,
  jobsDir,
  now = Date.now,
  log = console.error,
}: SweepDeps): Promise<string[]> => {
  const removed: string[] = [];
  const at = now();
  for (const job of await store.list()) {
    if (!isExpired(job, at)) continue;
    try {
      await removeJob(store, jobsDir, job.id);
      removed.push(job.id);
    } catch (error) {
      log(`couldn't remove expired job ${job.id}; will retry:`, error);
    }
  }
  return removed;
};

/* Sweeps on a timer. unref: the timer alone never keeps the process
 * running. */
export const startSweeper = (
  deps: SweepDeps,
  intervalMs: number = SWEEP_INTERVAL_MS,
): { stop: () => void } => {
  const timer = setInterval(() => {
    void sweepExpired(deps);
  }, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
};

/* At startup the store is empty, so every job folder on disk is left over
 * from an earlier run. Only folders named like a job id are removed:
 * anything else in jobsDir is someone else's, so it's left alone. Returns
 * the names removed. */
export const wipeOrphans = async (jobsDir: string): Promise<string[]> => {
  const entries = await readdir(jobsDir, { withFileTypes: true })
    .catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    });
  const orphans = entries
    .filter((entry) => entry.isDirectory() && isJobId(entry.name))
    .map((entry) => entry.name);
  for (const name of orphans) {
    await rm(path.join(jobsDir, name), { recursive: true, force: true });
  }
  return orphans;
};
