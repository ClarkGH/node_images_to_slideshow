import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_PORT, DEFAULTS, isOrigin, readConfig } from "./config.ts";

describe("readConfig defaults", () => {
  it("runs locally with nothing set", () => {
    expect(readConfig({})).toEqual({
      port: DEFAULT_PORT,
      jobsDir: path.join(os.tmpdir(), "slideshow-jobs"),
      jobTtlMs: DEFAULTS.jobTtlSeconds * 1000,
      queueCap: DEFAULTS.queueCap,
      renderTimeoutMs: DEFAULTS.renderTimeoutSeconds * 1000,
      allowedOrigin: "http://localhost:3000",
      ffmpegPath: "ffmpeg",
      maxFrames: 30,
      canvas: { width: 640, height: 360 },
    });
  });

  it("defaults to port 4000 and allows Shotlify's dev server (3000)", () => {
    const config = readConfig({});

    expect(config.port).toBe(4000);
    expect(config.allowedOrigin).toBe("http://localhost:3000");
  });

  it("treats blank values as unset", () => {
    expect(readConfig({ PORT: " ", QUEUE_CAP: "", ALLOWED_ORIGIN: "  " }))
      .toEqual(readConfig({}));
  });
});

describe("PORT", () => {
  it.each([["1", 1], ["8080", 8080], ["65535", 65535], [" 5000 ", 5000]])(
    "reads %j as %i",
    (raw, port) => {
      expect(readConfig({ PORT: raw }).port).toBe(port);
    },
  );

  it.each(["0", "65536", "-1", "80.5", "1e3", "0x50", "abc", "40 00"])(
    "refuses %j with a message naming it",
    (raw) => {
      expect(() => readConfig({ PORT: raw }))
        .toThrow(`PORT must be a whole number 1-65535, got "${raw.trim()}"`);
    },
  );
});

describe("whole-number settings", () => {
  it("reads seconds as milliseconds", () => {
    const config = readConfig({
      JOB_TTL_SECONDS: "60",
      RENDER_TIMEOUT_SECONDS: "90",
    });

    expect(config.jobTtlMs).toBe(60_000);
    expect(config.renderTimeoutMs).toBe(90_000);
  });

  it("allows a queue cap of 0 (no waiting: one job at a time)", () => {
    expect(readConfig({ QUEUE_CAP: "0" }).queueCap).toBe(0);
  });

  it.each([
    ["JOB_TTL_SECONDS", "0"],
    ["JOB_TTL_SECONDS", "86401"],
    ["RENDER_TIMEOUT_SECONDS", "0"],
    ["QUEUE_CAP", "-2"],
    ["QUEUE_CAP", "five"],
  ])("refuses %s=%j, naming the setting", (name, raw) => {
    expect(() => readConfig({ [name]: raw })).toThrow(`${name} must be`);
  });
});

describe("ALLOWED_ORIGIN", () => {
  it.each([
    "https://shotlify.example.com",
    "http://localhost:3000",
    "https://slideshow-sigma.vercel.app",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
  ])("accepts the single origin %s", (origin) => {
    expect(readConfig({ ALLOWED_ORIGIN: origin }).allowedOrigin)
      .toBe(origin);
  });

  it.each([
    ["a wildcard", "*"],
    ["a wildcard subdomain", "https://*.vercel.app"],
    ["a trailing slash", "https://example.com/"],
    ["a path", "https://example.com/app"],
    ["no scheme", "example.com"],
    ["another scheme", "ftp://example.com"],
    ["two origins", "https://a.com,https://b.com"],
  ])("refuses %s", (_, raw) => {
    expect(() => readConfig({ ALLOWED_ORIGIN: raw }))
      .toThrow("ALLOWED_ORIGIN must be one origin");
  });
});

/* Same cases as Shotlify's origin.spec.ts: keep them in sync. */
describe("isOrigin", () => {
  it.each([
    "http://localhost:4000",
    "https://render.example.com",
    "https://render.example.com:8443",
    "http://127.0.0.1:4000",
    "http://[::1]:4000",
  ])("takes %s", (raw) => {
    expect(isOrigin(raw)).toBe(true);
  });

  it.each([
    ["a trailing slash", "http://localhost:4000/"],
    ["a path", "https://render.example.com/jobs"],
    ["a query", "https://render.example.com?x=1"],
    ["a wildcard host", "https://*.example.com"],
    ["another scheme", "ftp://render.example.com"],
    ["no scheme", "render.example.com"],
    ["two origins", "https://a.example.com https://b.example.com"],
    ["a CSP injection", "https://a.example.com; script-src *"],
    ["uppercase (the browser lowercases it)", "https://Render.example.com"],
    ["a default port spelled out", "https://render.example.com:443"],
    ["an empty string", ""],
  ])("refuses %s", (_, raw) => {
    expect(isOrigin(raw)).toBe(false);
  });
});

describe("JOBS_DIR", () => {
  it("accepts an absolute folder", () => {
    expect(readConfig({ JOBS_DIR: "/srv/jobs" }).jobsDir).toBe("/srv/jobs");
  });

  it("tidies an absolute path", () => {
    expect(readConfig({ JOBS_DIR: "/srv/jobs/../jobs/" }).jobsDir)
      .toBe("/srv/jobs");
  });

  it.each([
    ["a relative path", "jobs"],
    ["a dot path", "./jobs"],
    ["the root", "/"],
    ["the root, dressed up", "/srv/.."],
  ])("refuses %s (startup clears old jobs inside it)", (_, raw) => {
    expect(() => readConfig({ JOBS_DIR: raw }))
      .toThrow("JOBS_DIR must be an absolute folder");
  });
});

describe("FFMPEG_PATH", () => {
  it.each([
    ["a command name", "ffmpeg7", "ffmpeg7"],
    ["an absolute path", "/usr/local/bin/ffmpeg", "/usr/local/bin/ffmpeg"],
    ["padding", "  /opt/ffmpeg  ", "/opt/ffmpeg"],
  ])("accepts %s", (_, raw, expected) => {
    expect(readConfig({ FFMPEG_PATH: raw }).ffmpegPath).toBe(expected);
  });

  it.each([
    ["a relative path", "bin/ffmpeg"],
    ["a dot path", "./ffmpeg"],
  ])("refuses %s", (_, raw) => {
    expect(() => readConfig({ FFMPEG_PATH: raw }))
      .toThrow("FFMPEG_PATH must be a command name or an absolute path");
  });
});


describe("MAX_FRAMES", () => {
  it.each([["1", 1], ["150", 150], ["999", 999]])("reads %j", (raw, n) => {
    expect(readConfig({ MAX_FRAMES: raw }).maxFrames).toBe(n);
  });

  it.each(["0", "1000", "-5", "12.5", "lots"])("refuses %j", (raw) => {
    expect(() => readConfig({ MAX_FRAMES: raw }))
      .toThrow(`MAX_FRAMES must be a whole number 1-999, got "${raw}"`);
  });
});

describe("VIDEO_SIZE", () => {
  it.each([
    ["640x360", 640, 360], ["1280x720", 1280, 720], [" 1920x1080 ", 1920, 1080],
  ])("reads %j", (raw, width, height) => {
    expect(readConfig({ VIDEO_SIZE: raw }).canvas).toEqual({ width, height });
  });

  it.each(["720p", "1281x720", "1280X720", "1280x721"])(
    "refuses %j, naming the presets",
    (raw) => {
      expect(() => readConfig({ VIDEO_SIZE: raw }))
        .toThrow("VIDEO_SIZE must be one of 640x360, 1280x720, 1920x1080");
    },
  );
});
