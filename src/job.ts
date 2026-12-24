/* A render job and the only ways it can change. Pure: every change
 * returns a new Job, and the store (2.2) saves it.
 *
 *   queued → rendering → done
 *                      → failed
 *
 * done and failed are final and get an expiry; anything else is a bug and
 * throws. A Job is plain JSON (strings, numbers, null; times as epoch ms)
 * so a future Redis store can save it as is. "Not set" is null, never
 * undefined: JSON.stringify drops undefined fields, which would change a
 * record's shape on the way through. */

import {
  DEFAULT_SETTINGS,
  type FailureCode,
  JOB_ID,
  type JobStatus,
  type Settings,
} from "./contract.ts";
import { type AudioType } from "./music.ts";

/* The statuses and failure codes are the contract's (contract.ts), so
 * what's stored and what clients are told can't disagree. */
export type { FailureCode, JobStatus };

export type Job = {
  /* A random UUID (crypto.randomUUID), never a counter. */
  id: string;
  status: JobStatus;
  frameCount: number;
  createdAt: number;
  updatedAt: number;
  /* Set when the job finishes or fails; the sweeper deletes it after. */
  expiresAt: number | null;
  /* Set only when status is "failed". */
  error: FailureCode | null;
  /* The uploaded song's type (it's saved as JobPaths.music[type]); null
   * for a silent video. */
  music: AudioType | null;
  /* How the slideshow plays, from the upload (or the defaults). */
  settings: Settings;
};

export class InvalidTransition extends Error {
  constructor(from: JobStatus, to: JobStatus) {
    super(`a job can't go from ${from} to ${to}`);
    this.name = "InvalidTransition";
  }
}

/* The contract's job id: what crypto.randomUUID() makes. Anything else
 * (uppercase, other versions, "../x") is refused before it's ever used in
 * a path or a lookup. */
export const isJobId = (text: string): boolean => JOB_ID.test(text);

export const newJob = (
  id: string,
  frameCount: number,
  now: number,
  {
    music = null,
    settings = DEFAULT_SETTINGS,
  }: { music?: AudioType | null; settings?: Settings } = {},
): Job => {
  if (!isJobId(id)) throw new Error(`newJob: "${id}" isn't a job id`);
  if (!Number.isInteger(frameCount) || frameCount < 1) {
    throw new Error(`newJob: frameCount must be at least 1, got ${frameCount}`);
  }
  return {
    id,
    status: "queued",
    frameCount,
    createdAt: now,
    updatedAt: now,
    expiresAt: null,
    error: null,
    music,
    settings,
  };
};

const expect = (job: Job, from: JobStatus, to: JobStatus) => {
  if (job.status !== from) throw new InvalidTransition(job.status, to);
};

export const startRendering = (job: Job, now: number): Job => {
  expect(job, "queued", "rendering");
  return { ...job, status: "rendering", updatedAt: now };
};

export const finish = (job: Job, now: number, ttlMs: number): Job => {
  expect(job, "rendering", "done");
  return { ...job, status: "done", updatedAt: now, expiresAt: now + ttlMs };
};

export const fail = (
  job: Job,
  code: FailureCode,
  now: number,
  ttlMs: number,
): Job => {
  expect(job, "rendering", "failed");
  return {
    ...job,
    status: "failed",
    updatedAt: now,
    expiresAt: now + ttlMs,
    error: code,
  };
};

/* Expired from the moment `expiresAt` arrives. Jobs still waiting or
 * rendering never expire (the render timeout bounds those instead). */
export const isExpired = (job: Job, now: number): boolean =>
  job.expiresAt !== null && now >= job.expiresAt;
