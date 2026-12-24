import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS } from "./contract.ts";
import {
  fail,
  finish,
  InvalidTransition,
  isExpired,
  isJobId,
  type Job,
  type JobStatus,
  newJob,
  startRendering,
} from "./job.ts";

const ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const TTL = 30 * 60 * 1000;

/* A job already in `status`, reached the legal way. */
const jobIn = (status: JobStatus): Job => {
  const queued = newJob(ID, 12, 1000);
  if (status === "queued") return queued;
  const rendering = startRendering(queued, 2000);
  if (status === "rendering") return rendering;
  return status === "done"
    ? finish(rendering, 3000, TTL)
    : fail(rendering, "render_failed", 3000, TTL);
};

describe("newJob", () => {
  it("starts queued, with nothing set that comes later", () => {
    expect(newJob(ID, 12, 1000)).toEqual({
      id: ID,
      status: "queued",
      frameCount: 12,
      createdAt: 1000,
      updatedAt: 1000,
      expiresAt: null,
      error: null,
      music: null,
      settings: DEFAULT_SETTINGS,
    });
  });

  it("keeps the song a job names", () => {
    expect(newJob(ID, 3, 1000, { music: "ogg" }).music).toBe("ogg");
  });

  it("keeps the settings a job names", () => {
    const settings = { secondsPerFrame: 3, transition: "dissolve" } as const;

    expect(newJob(ID, 3, 1000, { settings }).settings).toEqual(settings);
  });

  it("takes ids made by crypto.randomUUID", () => {
    const id = randomUUID();

    expect(newJob(id, 1, 0).id).toBe(id);
  });

  it.each(["not-an-id", "", ID.toUpperCase()])("refuses id %j", (id) => {
    expect(() => newJob(id, 1, 0)).toThrow("isn't a job id");
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses frameCount %s", (count) => {
    expect(() => newJob(ID, count, 0)).toThrow("frameCount");
  });
});

describe("transitions", () => {
  it("goes queued → rendering → done, setting the expiry at the end", () => {
    const done = finish(startRendering(newJob(ID, 3, 1000), 2000), 5000, TTL);

    expect(done).toMatchObject({
      status: "done",
      createdAt: 1000,
      updatedAt: 5000,
      expiresAt: 5000 + TTL,
      error: null,
    });
  });

  it("goes rendering → failed, keeping the code", () => {
    const failed = fail(jobIn("rendering"), "render_timeout", 9000, TTL);

    expect(failed).toMatchObject({
      status: "failed",
      updatedAt: 9000,
      expiresAt: 9000 + TTL,
      error: "render_timeout",
    });
  });

  const moves = {
    startRendering: (job: Job) => startRendering(job, 10_000),
    finish: (job: Job) => finish(job, 10_000, TTL),
    fail: (job: Job) => fail(job, "render_failed", 10_000, TTL),
  };
  const legal = new Set([
    "queued startRendering",
    "rendering finish",
    "rendering fail",
  ]);
  const statuses: JobStatus[] = ["queued", "rendering", "done", "failed"];
  const names = Object.keys(moves) as (keyof typeof moves)[];
  const every = statuses.flatMap((from) =>
    names.map((move) => [from, move] as const));

  it.each(every)("from %s, %s is allowed only if it's legal", (from, move) => {
    const attempt = () => moves[move](jobIn(from));

    if (legal.has(`${from} ${move}`)) expect(attempt).not.toThrow();
    else expect(attempt).toThrow(InvalidTransition);
  });

  it("names both states when it refuses", () => {
    expect(() => startRendering(jobIn("done"), 0))
      .toThrow("a job can't go from done to rendering");
  });

  it("never changes the job it was given", () => {
    const queued = jobIn("queued");
    const before = structuredClone(queued);

    startRendering(queued, 5000);

    expect(queued).toEqual(before);
  });
});

describe("isExpired", () => {
  it("is false for jobs still waiting or rendering, however old", () => {
    expect(isExpired(jobIn("queued"), Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(isExpired(jobIn("rendering"), Number.MAX_SAFE_INTEGER))
      .toBe(false);
  });

  it("turns true the moment expiresAt arrives", () => {
    const done = jobIn("done");
    const at = done.expiresAt ?? 0;

    expect(isExpired(done, at - 1)).toBe(false);
    expect(isExpired(done, at)).toBe(true);
  });
});

describe("a Job is plain JSON (ready for a Redis store)", () => {
  it.each(["queued", "rendering", "done", "failed"] as const)(
    "survives a JSON round trip unchanged when %s",
    (status) => {
      const job = jobIn(status);
      const roundTrip = JSON.parse(JSON.stringify(job)) as Job;

      expect(roundTrip).toEqual(job);
      // Every field is still there: none was undefined and dropped.
      expect(Object.keys(roundTrip)).toEqual(Object.keys(job));
    },
  );
});

describe("isJobId", () => {
  it("accepts what crypto.randomUUID makes", () => {
    for (let i = 0; i < 50; i += 1) expect(isJobId(randomUUID())).toBe(true);
  });

  it.each([
    ["path traversal", "../../etc/passwd"],
    ["a traversal tucked in", `${ID}/../x`],
    ["uppercase", ID.toUpperCase()],
    ["not version 4", "3f2b8c1e-9a4d-1e6f-8b7a-1c2d3e4f5a6b"],
    ["wrong variant", "3f2b8c1e-9a4d-4e6f-cb7a-1c2d3e4f5a6b"],
    ["no dashes", ID.replaceAll("-", "")],
    ["a trailing newline", `${ID}\n`],
    ["empty", ""],
  ])("refuses %s", (_, text) => {
    expect(isJobId(text)).toBe(false);
  });
});
