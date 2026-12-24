/* Renders queued jobs one at a time. The only code that moves a job
 * forward (the HTTP side only creates and reads jobs). Its own module,
 * started by server.ts, so with Redis it can become its own process.
 *
 * One job: take it → rendering → render its frames, with a timeout →
 * done, or failed (render_failed / render_timeout). On a timeout the
 * render is aborted and the worker waits for it to actually stop before
 * the next job starts: two renders never overlap. */
import { readdir } from "node:fs/promises";
import path from "node:path";

import { fail, finish, type Job, startRendering } from "./job.ts";
import { jobPaths } from "./paths.ts";
import { type JobQueue } from "./queue.ts";
import { type Render } from "./render.ts";
import { type Music } from "./renderArgs.ts";
import { type JobStore } from "./store.ts";

export type WorkerDeps = {
  store: JobStore;
  queue: JobQueue;
  render: Render;
  jobsDir: string;
  ttlMs: number;
  renderTimeoutMs: number;
  /* The clock; specs pass a fake. */
  now?: () => number;
  log?: (...args: unknown[]) => void;
  /* Progress lines: stdout, so hosts don't file them as errors. */
  info?: (line: string) => void;
};

export type Worker = {
  /* There may be new work: start draining the queue if idle. */
  kick: () => void;
  /* Resolves once the queue is empty and nothing is rendering. */
  idle: () => Promise<void>;
  /* No new jobs; resolves when the current one has finished. */
  stop: () => Promise<void>;
};

export const startWorker = ({
  store,
  queue,
  render,
  jobsDir,
  ttlMs,
  renderTimeoutMs,
  now = Date.now,
  log = console.error,
  info = console.log,
}: WorkerDeps): Worker => {
  let draining: Promise<void> | null = null;
  let stopped = false;

  /* A missing song file makes ffmpeg fail: render_failed, never a
   * silent video. */
  const musicFor = (job: Job): Music | null =>
    job.music === null ? null
      : { file: jobPaths(jobsDir, job.id).music[job.music], type: job.music };

  const renderOne = async (id: string) => {
    const queued = await store.get(id);
    if (!queued) return; // removed while it waited
    const rendering = startRendering(queued, now());
    await store.save(rendering);

    const paths = jobPaths(jobsDir, id);
    // fileNameFor names sort in frame order.
    const frames = (await readdir(paths.frames))
      .sort()
      .map((name) => path.join(paths.frames, name));

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, renderTimeoutMs);
    const started = now();
    info(`job ${id} rendering ${frames.length} frame(s)`);
    try {
      const music = musicFor(queued);
      await render(frames, paths.video,
        { signal: controller.signal, music, settings: queued.settings });
      await store.save(finish(rendering, now(), ttlMs));
      info(`job ${id} done in ${now() - started}ms`);
    } catch (error) {
      log(`job ${id} ${timedOut ? "timed out" : "failed"} after ` +
        `${now() - started}ms:`, error);
      const code = timedOut ? "render_timeout" : "render_failed";
      await store.save(fail(rendering, code, now(), ttlMs));
    } finally {
      clearTimeout(timer);
    }
  };

  const drain = async () => {
    while (!stopped) {
      const id = await queue.take();
      if (id === null) return;
      try {
        await renderOne(id);
      } catch (error) {
        // A bug or a store failure: log it and keep the queue moving.
        log(`job ${id} couldn't be processed:`, error);
      } finally {
        await queue.finished(id);
      }
    }
  };

  const kick = () => {
    if (draining || stopped) return;
    draining = drain().finally(() => {
      draining = null;
      // A job may have arrived just as the loop found the queue empty.
      void queue.depth().then((waiting) => {
        if (waiting > 0) kick();
      });
    });
  };

  /* Checks the queue itself rather than trusting `draining`: the re-kick
   * above runs a moment after a drain ends, and idle() mustn't report
   * empty in that gap while a job is still waiting. */
  const idle = async () => {
    for (;;) {
      if (draining) {
        await draining;
      } else if (!stopped && (await queue.depth()) > 0) {
        kick();
      } else {
        return;
      }
    }
  };

  return {
    kick,
    idle,
    stop: async () => {
      stopped = true;
      await idle();
    },
  };
};
