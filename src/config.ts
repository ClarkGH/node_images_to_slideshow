/* Settings read from the environment. Pure: takes the env, returns
 * values or throws, so a bad setting stops startup with a clear message
 * instead of a server running with a surprise. Every setting has a safe
 * local default. */
import os from "node:os";
import path from "node:path";

import { MAX_FRAMES } from "./limits.ts";
import { CANVAS, type Canvas } from "./renderArgs.ts";

export type Config = {
  port: number;
  /* Where each job's folder lives. */
  jobsDir: string;
  /* How long a finished job (and its video) is kept. */
  jobTtlMs: number;
  /* Jobs allowed to wait; past it, new jobs get 503 queue_full. */
  queueCap: number;
  /* A render running longer than this is killed (render_timeout). */
  renderTimeoutMs: number;
  /* The one browser origin allowed to call the API (CORS). */
  allowedOrigin: string;
  ffmpegPath: string;
  /* Photos one slideshow may hold. */
  maxFrames: number;
  /* The video's size; every photo is fit onto it. */
  canvas: Canvas;
};

/* 4000, not 3000: Shotlify's dev server has 3000. */
export const DEFAULT_PORT = 4000;

export const DEFAULTS = {
  jobsDir: path.join(os.tmpdir(), "slideshow-jobs"),
  jobTtlSeconds: 30 * 60,
  queueCap: 5,
  renderTimeoutSeconds: 2 * 60,
  allowedOrigin: "http://localhost:3000",
  ffmpegPath: "ffmpeg",
  maxFrames: MAX_FRAMES,
  canvas: CANVAS,
};

/* Frame field names have three digits (contract.ts): 000-999. */
export const MAX_FRAMES_CEILING = 999;

/* Presets, not any WxH: 16:9 with even sides, which x264 needs. */
export const VIDEO_SIZES: Record<string, Canvas> = {
  "640x360": { width: 640, height: 360 },
  "1280x720": { width: 1280, height: 720 },
  "1920x1080": { width: 1920, height: 1080 },
};

/* A whole number in [min, max], or `fallback` when unset or blank. */
const wholeNumber = (
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) {
    throw new Error(
      `${name} must be a whole number ${min}-${max}, got "${raw}"`,
    );
  }
  return value;
};

/* Real host names and IP addresses only. The URL parser itself accepts
 * "https://*.vercel.app", so a wildcard has to be refused here. */
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/i;

/* Shotlify's src/env/origin.mjs has the same rule and test cases: change
 * one, change both. */
export const isOrigin = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      HOST.test(url.hostname) &&
      url.origin === raw;
  } catch {
    return false;
  }
};

const readOrigin = (env: NodeJS.ProcessEnv): string => {
  const raw = env.ALLOWED_ORIGIN?.trim();
  if (!raw) return DEFAULTS.allowedOrigin;
  if (!isOrigin(raw)) {
    throw new Error(
      `ALLOWED_ORIGIN must be one origin like https://example.com, ` +
        `got "${raw}"`,
    );
  }
  return raw;
};

/* An absolute folder: startup clears old job folders inside it, so a
 * relative path that resolves somewhere surprising isn't allowed. */
const readJobsDir = (env: NodeJS.ProcessEnv): string => {
  const raw = env.JOBS_DIR?.trim();
  if (!raw) return DEFAULTS.jobsDir;
  if (!path.isAbsolute(raw) || path.resolve(raw) === path.parse(raw).root) {
    throw new Error(
      `JOBS_DIR must be an absolute folder, not the root, got "${raw}"`,
    );
  }
  return path.resolve(raw);
};

/* A bare name found on PATH, or an absolute path. A relative path would
 * depend on where the server was started. */
const readFfmpegPath = (env: NodeJS.ProcessEnv): string => {
  const raw = env.FFMPEG_PATH?.trim();
  if (!raw) return DEFAULTS.ffmpegPath;
  if (!path.isAbsolute(raw) && raw.includes(path.sep)) {
    throw new Error(
      `FFMPEG_PATH must be a command name or an absolute path, got "${raw}"`,
    );
  }
  return raw;
};

const readVideoSize = (env: NodeJS.ProcessEnv): Canvas => {
  const raw = env.VIDEO_SIZE?.trim();
  if (!raw) return DEFAULTS.canvas;
  const canvas = VIDEO_SIZES[raw];
  if (!canvas) {
    throw new Error(`VIDEO_SIZE must be one of ` +
      `${Object.keys(VIDEO_SIZES).join(", ")}, got "${raw}"`);
  }
  return canvas;
};

export const readConfig = (env: NodeJS.ProcessEnv): Config => ({
  port: wholeNumber(env, "PORT", DEFAULT_PORT, 1, 65535),
  jobsDir: readJobsDir(env),
  jobTtlMs:
    wholeNumber(env, "JOB_TTL_SECONDS", DEFAULTS.jobTtlSeconds, 1, 86_400) *
    1000,
  queueCap: wholeNumber(env, "QUEUE_CAP", DEFAULTS.queueCap, 0, 1000),
  renderTimeoutMs:
    wholeNumber(env, "RENDER_TIMEOUT_SECONDS",
      DEFAULTS.renderTimeoutSeconds, 1, 3600) * 1000,
  allowedOrigin: readOrigin(env),
  ffmpegPath: readFfmpegPath(env),
  maxFrames: wholeNumber(env, "MAX_FRAMES", DEFAULTS.maxFrames, 1,
    MAX_FRAMES_CEILING),
  canvas: readVideoSize(env),
});
