import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newJob } from "./job.ts";
import { jobPaths } from "./paths.ts";
import { createMemoryQueue } from "./queue.ts";
import { type Settings } from "./contract.ts";
import { type Render } from "./render.ts";
import { createMemoryStore } from "./store.ts";
import { startWorker } from "./worker.ts";

const IDS = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
];
const [A = "", B = "", C = ""] = IDS;
const TTL = 60_000;

describe("startWorker", () => {
  let jobsDir: string;
  let clock: number;
  const now = () => clock;
  const log = vi.fn();
  const info = vi.fn();

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "worker-spec-"));
    clock = 1000;
    log.mockReset();
    info.mockReset();
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
  });

  /* A queued job with frame files on disk, as POST /jobs will leave it. */
  const setup = (
    render: Render,
    { cap = 5, renderTimeoutMs = 5000 } = {},
  ) => {
    const store = createMemoryStore();
    const queue = createMemoryQueue(cap);
    const worker = startWorker({
      store, queue, render, jobsDir, ttlMs: TTL, renderTimeoutMs, now, log,
      info,
    });
    const add = async (id: string, names = ["0001.jpg", "0002.png"]) => {
      const { frames } = jobPaths(jobsDir, id);
      await mkdir(frames, { recursive: true });
      for (const name of names) await writeFile(path.join(frames, name), "x");
      await store.create(newJob(id, names.length, clock));
      await queue.enqueue(id);
    };
    return { store, queue, worker, add };
  };

  it("renders a queued job and marks it done, with its expiry", async () => {
    const calls: [string[], string][] = [];
    const render: Render = async (images, output) => {
      calls.push([images, output]);
      clock = 4000;
      await Promise.resolve();
    };
    const { store, worker, add } = setup(render);
    await add(A, ["0002.png", "0010.jpg", "0001.jpg"]);

    worker.kick();
    await worker.idle();

    const { frames, video } = jobPaths(jobsDir, A);
    expect(calls).toEqual([[
      ["0001.jpg", "0002.png", "0010.jpg"].map((n) => path.join(frames, n)),
      video,
    ]]);
    expect(await store.get(A)).toMatchObject({
      status: "done", updatedAt: 4000, expiresAt: 4000 + TTL, error: null,
    });
  });

  it("logs the start and finish, with frames and time, to info", async () => {
    const render: Render = async () => {
      clock = 4000;
      await Promise.resolve();
    };
    const { worker, add } = setup(render);
    await add(A, ["0001.jpg", "0002.png", "0003.jpg"]);

    worker.kick();
    await worker.idle();

    expect(info.mock.calls).toEqual([
      [`job ${A} rendering 3 frame(s)`],
      [`job ${A} done in 3000ms`],
    ]);
    expect(log).not.toHaveBeenCalled();
  });

  it("marks a failed render render_failed and logs why", async () => {
    const render: Render = () => {
      clock = 1500;
      return Promise.reject(new Error("ffmpeg exit 1"));
    };
    const { store, worker, add } = setup(render);
    await add(A);

    worker.kick();
    await worker.idle();

    expect(await store.get(A))
      .toMatchObject({ status: "failed", error: "render_failed" });
    expect(log).toHaveBeenCalledWith(
      `job ${A} failed after 500ms:`, new Error("ffmpeg exit 1"));
    expect(info.mock.calls.flat().join()).not.toContain("done");
  });

  it("shows the job as rendering while the render runs", async () => {
    let release = () => {};
    const render: Render = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const { store, worker, add } = setup(render);
    await add(A);

    worker.kick();
    await vi.waitFor(async () => {
      expect((await store.get(A))?.status).toBe("rendering");
    });
    release();
    await worker.idle();

    expect((await store.get(A))?.status).toBe("done");
  });

  it("aborts a render past the timeout and marks it render_timeout",
    async () => {
      let aborted = false;
      // Stops only when told to, like ffmpeg on a kill.
      const render: Render = (_images, _output, { signal } = {}) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("killed"));
          });
        });
      const { store, worker, add } = setup(render,
        { renderTimeoutMs: 30 });
      await add(A);

      worker.kick();
      await worker.idle();

      expect(aborted).toBe(true);
      expect(await store.get(A))
        .toMatchObject({ status: "failed", error: "render_timeout" });
    });

  it("renders one job at a time, first in first out", async () => {
    const order: string[] = [];
    let running = 0;
    let most = 0;
    const render: Render = async (_images, output) => {
      running += 1;
      most = Math.max(most, running);
      order.push(path.basename(path.dirname(output)));
      await new Promise((resolve) => setTimeout(resolve, 10));
      running -= 1;
    };
    const { worker, add } = setup(render);
    for (const id of IDS) await add(id);

    worker.kick();
    worker.kick(); // a second kick while busy changes nothing
    await worker.idle();

    expect(order).toEqual(IDS);
    expect(most).toBe(1);
  });

  it("waits for a timed-out render to really stop before the next one",
    async () => {
      const events: string[] = [];
      const render: Render = (_images, output, { signal } = {}) => {
        const id = path.basename(path.dirname(output));
        events.push(`start ${id}`);
        return new Promise((resolve, reject) => {
          if (id === B) {
            resolve();
            return;
          }
          // A slow to die: it takes a while after the abort to stop.
          signal?.addEventListener("abort", () => {
            setTimeout(() => {
              events.push(`stopped ${id}`);
              reject(new Error("killed"));
            }, 40);
          });
        });
      };
      const { worker, add } = setup(render, { renderTimeoutMs: 20 });
      await add(A);
      await add(B);

      worker.kick();
      await worker.idle();

      expect(events).toEqual([`start ${A}`, `stopped ${A}`, `start ${B}`]);
    });

  it("keeps going after a job fails", async () => {
    const render: Render = (_images, output) =>
      path.basename(path.dirname(output)) === A
        ? Promise.reject(new Error("bad frames"))
        : Promise.resolve();
    const { store, worker, add } = setup(render);
    await add(A);
    await add(B);

    worker.kick();
    await worker.idle();

    expect((await store.get(A))?.status).toBe("failed");
    expect((await store.get(B))?.status).toBe("done");
  });

  it("skips a job removed while it waited", async () => {
    const render = vi.fn<Render>(() => Promise.resolve());
    const { store, worker, add } = setup(render);
    await add(A);
    await add(B);
    await store.delete(A);

    worker.kick();
    await worker.idle();

    expect(render).toHaveBeenCalledTimes(1);
    expect((await store.get(B))?.status).toBe("done");
  });

  it("picks up a job that arrives while it's busy", async () => {
    let release = () => {};
    let first = true;
    const render: Render = () =>
      first
        ? new Promise((resolve) => {
          first = false;
          release = resolve;
        })
        : Promise.resolve();
    const { store, worker, add } = setup(render);
    await add(A);
    worker.kick();
    await vi.waitFor(async () => {
      expect((await store.get(A))?.status).toBe("rendering");
    });

    await add(B);
    worker.kick(); // ignored: busy
    release();
    await worker.idle();

    expect((await store.get(B))?.status).toBe("done");
  });

  it("frees the queue slot whatever happens", async () => {
    const render: Render = () => Promise.reject(new Error("nope"));
    const { queue, worker, add } = setup(render, { cap: 0 });
    await add(A);
    expect(await queue.enqueue(B)).toBe(false); // full while A is in

    worker.kick();
    await worker.idle();

    expect(await queue.enqueue(B)).toBe(true);
  });

  it("stops taking jobs once stopped, finishing the current one",
    async () => {
      let release = () => {};
      const render = vi.fn<Render>(() =>
        new Promise((resolve) => {
          release = resolve;
        }));
      const { store, worker, add } = setup(render);
      await add(A);
      await add(C);
      worker.kick();
      await vi.waitFor(() => {
        expect(render).toHaveBeenCalledTimes(1);
      });

      const stopping = worker.stop();
      release();
      await stopping;

      expect((await store.get(A))?.status).toBe("done");
      expect((await store.get(C))?.status).toBe("queued");
      expect(render).toHaveBeenCalledTimes(1);
    });
});

describe("startWorker with music", () => {
  let jobsDir: string;

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "worker-music-"));
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
  });

  const run = async (music: "mp3" | "ogg" | null, settings?: Settings) => {
    const store = createMemoryStore();
    const queue = createMemoryQueue(5);
    const render = vi.fn<Render>(() => Promise.resolve());
    const worker = startWorker({
      store, queue, render, jobsDir, ttlMs: TTL, renderTimeoutMs: 5000,
      log: () => undefined, info: () => undefined,
    });
    const { frames } = jobPaths(jobsDir, A);
    await mkdir(frames, { recursive: true });
    await writeFile(path.join(frames, "0001.jpg"), "x");
    await store.create(newJob(A, 1, 0, { music, settings }));
    await queue.enqueue(A);
    worker.kick();
    await worker.idle();
    return { job: await store.get(A), render };
  };

  it("hands the render the job's song and its type", async () => {
    const { job, render } = await run("ogg");

    expect(job?.status).toBe("done");
    expect(render.mock.calls[0]?.[2]?.music).toEqual({
      file: jobPaths(jobsDir, A).music.ogg, type: "ogg",
    });
  });

  it("hands the render the job's own settings", async () => {
    const settings = { secondsPerFrame: 8, transition: "pixelize" } as const;

    const { render } = await run(null, settings);

    expect(render.mock.calls[0]?.[2]?.settings).toEqual(settings);
  });

  it("renders silent when the job has no song", async () => {
    const { render } = await run(null);

    expect(render.mock.calls[0]?.[2]?.music).toBeNull();
  });

  it("never lists the song as a frame", async () => {
    const { render } = await run("mp3");

    expect(render.mock.calls[0]?.[0]).toEqual([
      path.join(jobPaths(jobsDir, A).frames, "0001.jpg"),
    ]);
  });
});
