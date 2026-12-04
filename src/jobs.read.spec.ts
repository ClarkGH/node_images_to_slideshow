import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "./app.ts";
import { ErrorResponse, JobStatusResponse } from "./contract.ts";
import { fail, finish, type Job, newJob, startRendering } from "./job.ts";
import { toStatusResponse } from "./jobs.ts";
import { jobPaths } from "./paths.ts";
import { createMemoryQueue } from "./queue.ts";
import { createMemoryStore, type JobStore } from "./store.ts";

const QUEUED = "11111111-1111-4111-8111-111111111111";
const RENDERING = "22222222-2222-4222-8222-222222222222";
const DONE = "33333333-3333-4333-8333-333333333333";
const FAILED = "44444444-4444-4444-8444-444444444444";
const EXPIRED = "55555555-5555-4555-8555-555555555555";
const UNKNOWN = "66666666-6666-4666-8666-666666666666";
const TTL = 60_000;
const NOW = 10_000;
/* Stand-in video bytes: sendFile doesn't care what's inside. */
const VIDEO = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");

describe("GET /jobs/:id and /jobs/:id/video", () => {
  let jobsDir: string;
  let store: JobStore;
  let app: ReturnType<typeof createApp>;

  const seed = async (job: Job, withVideo = false) => {
    await store.create(job);
    if (withVideo) {
      const { dir, video } = jobPaths(jobsDir, job.id);
      await mkdir(dir, { recursive: true });
      await writeFile(video, VIDEO);
    }
  };

  beforeEach(async () => {
    jobsDir = await mkdtemp(path.join(os.tmpdir(), "jobs-read-spec-"));
    store = createMemoryStore();
    app = createApp({
      jobs: {
        store, queue: createMemoryQueue(5), jobsDir, kick: () => undefined,
        now: () => NOW,
      },
    });
    const rendering = startRendering(newJob(RENDERING, 2, 0), 100);
    await seed(newJob(QUEUED, 2, 0));
    await seed(rendering);
    await seed(finish(startRendering(newJob(DONE, 2, 0), 100), 200, TTL),
      true);
    await seed(fail(startRendering(newJob(FAILED, 2, 0), 100),
      "render_timeout", 200, TTL));
    // Finished long ago: past its expiry at NOW, though still stored.
    await seed(finish(startRendering(newJob(EXPIRED, 2, 0), 0), 1, 100),
      true);
  });

  afterEach(async () => {
    await rm(jobsDir, { recursive: true, force: true });
  });

  const expectNotFound = (response: request.Response) => {
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
    expect(ErrorResponse.safeParse(response.body).success).toBe(true);
  };

  describe("toStatusResponse", () => {
    it("shows only what the contract has", async () => {
      const job = await store.get(FAILED);
      if (!job) throw new Error("seed missing");

      expect(toStatusResponse(job)).toEqual({
        id: FAILED, status: "failed", error: "render_timeout",
        expiresAt: 200 + TTL,
      });
    });
  });

  describe("GET /jobs/:id", () => {
    it.each([
      ["queued", QUEUED, null, null],
      ["rendering", RENDERING, null, null],
      ["done", DONE, null, 200 + TTL],
      ["failed", FAILED, "render_timeout", 200 + TTL],
    ])("reports a %s job", async (status, id, error, expiresAt) => {
      const response = await request(app).get(`/jobs/${id}`);

      expect(response.status).toBe(200);
      expect(JobStatusResponse.parse(response.body))
        .toEqual({ id, status, error, expiresAt });
    });

    it("says not_found for a job it never had", async () => {
      expectNotFound(await request(app).get(`/jobs/${UNKNOWN}`));
    });

    it("says not_found once a job has expired, before any sweep",
      async () => {
        expectNotFound(await request(app).get(`/jobs/${EXPIRED}`));
      });

    it.each([
      ["not a uuid", "/jobs/not-a-uuid"],
      // Valid in lowercase; the seeded ids are digits only, so no
      // uppercase of those would differ.
      ["an uppercase id", "/jobs/3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B"],
      ["an encoded traversal", "/jobs/..%2F..%2Fetc%2Fpasswd"],
    ])("says not_found for %s without asking the store", async (_, url) => {
      const get = vi.spyOn(store, "get");

      expectNotFound(await request(app).get(url));
      expect(get).not.toHaveBeenCalled();
    });
  });

  describe("GET /jobs/:id/video", () => {
    it("streams a finished job's video as an MP4", async () => {
      const response = await request(app).get(`/jobs/${DONE}/video`)
        .buffer(true).parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        });

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toBe("video/mp4");
      expect(response.headers["accept-ranges"]).toBe("bytes");
      expect(response.headers["content-disposition"]).toBeUndefined();
      expect(response.body).toEqual(VIDEO);
    });

    it("answers a Range request with just that part (so <video> can seek)",
      async () => {
        const response = await request(app).get(`/jobs/${DONE}/video`)
          .set("Range", "bytes=10-19")
          .buffer(true).parse((res, done) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => done(null, Buffer.concat(chunks)));
          });

        expect(response.status).toBe(206);
        expect(response.headers["content-range"])
          .toBe(`bytes 10-19/${VIDEO.length}`);
        expect(response.body).toEqual(VIDEO.subarray(10, 20));
      });

    it("asks the browser to save it with ?download=1", async () => {
      const response = await request(app)
        .get(`/jobs/${DONE}/video?download=1`);

      expect(response.status).toBe(200);
      expect(response.headers["content-disposition"])
        .toBe('attachment; filename="slideshow.mp4"');
    });

    it.each([["queued", QUEUED], ["rendering", RENDERING]])(
      "says not_ready (409) while the job is %s",
      async (_, id) => {
        const response = await request(app).get(`/jobs/${id}/video`);

        expect(response.status).toBe(409);
        expect(response.body).toEqual({ error: "not_ready" });
      },
    );

    it("says not_found for a failed job: no video is coming", async () => {
      expectNotFound(await request(app).get(`/jobs/${FAILED}/video`));
    });

    it("says not_found for an expired job, file or no file", async () => {
      expectNotFound(await request(app).get(`/jobs/${EXPIRED}/video`));
    });

    it("says not_found if the file went missing (a cleanup race)",
      async () => {
        await rm(jobPaths(jobsDir, DONE).video);

        expectNotFound(await request(app).get(`/jobs/${DONE}/video`));
      });

    it.each([
      ["not a uuid", "/jobs/not-a-uuid/video"],
      ["an encoded traversal", "/jobs/..%2F..%2Fetc/video"],
    ])("says not_found for %s without asking the store", async (_, url) => {
      const get = vi.spyOn(store, "get");

      expectNotFound(await request(app).get(url));
      expect(get).not.toHaveBeenCalled();
    });
  });

  describe("nothing is kept after a download", () => {
    /* A deletion would happen just after the response ends, so wait a
     * moment first: checking at once would pass even if it was coming. */
    const stillThere = async (id: string) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return (await store.get(id)) !== null &&
        existsSync(jobPaths(jobsDir, id).video);
    };

    it("deletes the job once the whole file is downloaded", async () => {
      await request(app).get(`/jobs/${DONE}/video?download=1`);

      await vi.waitFor(async () => {
        expect(await store.get(DONE)).toBeNull();
      });
      expect(existsSync(jobPaths(jobsDir, DONE).dir)).toBe(false);
      expectNotFound(await request(app).get(`/jobs/${DONE}`));
    });

    it("keeps it for playback, however many times", async () => {
      await request(app).get(`/jobs/${DONE}/video`);
      await request(app).get(`/jobs/${DONE}/video`)
        .set("Range", "bytes=0-9");

      expect(await stillThere(DONE)).toBe(true);
    });

    it("keeps it after a HEAD request, which sends no file", async () => {
      const response = await request(app)
        .head(`/jobs/${DONE}/video?download=1`);

      expect(response.status).toBe(200);
      expect(await stillThere(DONE)).toBe(true);
    });

    it("keeps it when a download only fetched part (Range)", async () => {
      const response = await request(app)
        .get(`/jobs/${DONE}/video?download=1`).set("Range", "bytes=0-9");

      expect(response.status).toBe(206);
      expect(await stillThere(DONE)).toBe(true);
    });

    it("keeps it when the download is cut off part way", async () => {
      const BIG = "77777777-7777-4777-8777-777777777777";
      await store.create(
        finish(startRendering(newJob(BIG, 2, 0), 100), 200, TTL));
      const { dir, video } = jobPaths(jobsDir, BIG);
      await mkdir(dir, { recursive: true });
      await writeFile(video, Buffer.alloc(20 * 1024 * 1024));
      const server = app.listen(0);
      const { port } = server.address() as AddressInfo;

      // Hang up as soon as the first bytes arrive.
      await new Promise<void>((resolve) => {
        const req = http.get(
          `http://127.0.0.1:${port}/jobs/${BIG}/video?download=1`,
          (res) => {
            res.once("data", () => {
              req.destroy();
              resolve();
            });
          });
        req.on("error", () => resolve());
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      server.close();

      expect(await stillThere(BIG)).toBe(true);
    });
  });
});
