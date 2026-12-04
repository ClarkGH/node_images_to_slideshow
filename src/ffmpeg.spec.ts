import { type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { checkFfmpeg, createFfmpegRunner, type Spawn } from "./ffmpeg.ts";

const fakeChild = () => {
  const child = Object.assign(new EventEmitter(), {
    stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return child;
};

const fakeSpawn = () => {
  const child = fakeChild();
  const spawnFn = vi.fn<Spawn>(() => child as unknown as ChildProcess);
  return { child, spawnFn };
};

describe("createFfmpegRunner", () => {
  it("runs the binary with the args as a list, never a shell", async () => {
    const { child, spawnFn } = fakeSpawn();
    const args = ["-i", "/job/my photo $(rm -rf ~).png", "/job/video.mp4"];

    const done = createFfmpegRunner("/usr/bin/ffmpeg", spawnFn)(args);
    child.emit("close", 0, null);

    await expect(done).resolves.toBeUndefined();
    expect(spawnFn).toHaveBeenCalledWith("/usr/bin/ffmpeg", args,
      expect.objectContaining({ shell: false }));
  });

  it("rejects with the exit code and ffmpeg's error output", async () => {
    const { child, spawnFn } = fakeSpawn();

    const done = createFfmpegRunner("ffmpeg", spawnFn)([]);
    child.stderr.write("Invalid PNG signature\n");
    await new Promise((resolve) => setImmediate(resolve));
    child.emit("close", 69, null);

    await expect(done).rejects
      .toThrow("ffmpeg failed (exit 69): Invalid PNG signature");
  });

  it("keeps only the end of a flood of error output", async () => {
    const { child, spawnFn } = fakeSpawn();

    const done = createFfmpegRunner("ffmpeg", spawnFn)([]);
    child.stderr.write("x".repeat(1_000_000) + "the last line");
    await new Promise((resolve) => setImmediate(resolve));
    child.emit("close", 1, null);

    const message = await done.then(() => "", (e: Error) => e.message);
    expect(message).toMatch(/the last line$/);
    expect(message.length).toBeLessThan(5000);
  });

  it("names the signal when ffmpeg was killed from outside", async () => {
    const { child, spawnFn } = fakeSpawn();

    const done = createFfmpegRunner("ffmpeg", spawnFn)([]);
    child.emit("close", null, "SIGSEGV");

    await expect(done).rejects.toThrow("ffmpeg failed (SIGSEGV)");
  });

  it("rejects when the binary can't start, settling once", async () => {
    const { child, spawnFn } = fakeSpawn();

    const done = createFfmpegRunner("nope", spawnFn)([]);
    child.emit("error", new Error("spawn nope ENOENT"));
    child.emit("close", -2, null);

    await expect(done).rejects.toThrow("ENOENT");
  });

  it("never starts when already aborted", async () => {
    const { spawnFn } = fakeSpawn();

    await expect(createFfmpegRunner("ffmpeg", spawnFn)([], AbortSignal.abort()))
      .rejects.toThrow("aborted before it started");
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("on abort kills ffmpeg and settles only once it has exited", async () => {
    const { child, spawnFn } = fakeSpawn();
    const controller = new AbortController();
    let settled = false;

    const done = createFfmpegRunner("ffmpeg", spawnFn)([], controller.signal)
      .finally(() => {
        settled = true;
      });
    controller.abort();
    await new Promise((resolve) => setImmediate(resolve));

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(settled).toBe(false);
    child.emit("close", null, "SIGKILL");
    await expect(done).rejects.toThrow("ffmpeg aborted");
  });

  it("treats a clean exit racing an abort as aborted", async () => {
    const { child, spawnFn } = fakeSpawn();
    const controller = new AbortController();

    const done = createFfmpegRunner("ffmpeg", spawnFn)([], controller.signal);
    controller.abort();
    child.emit("close", 0, null);

    await expect(done).rejects.toThrow("ffmpeg aborted");
  });

  it("stops listening to the signal once settled", async () => {
    const { child, spawnFn } = fakeSpawn();
    const controller = new AbortController();

    const done = createFfmpegRunner("ffmpeg", spawnFn)([], controller.signal);
    child.emit("close", 0, null);
    await done;
    controller.abort();

    expect(child.kill).not.toHaveBeenCalled();
  });
});

describe("createFfmpegRunner (real ffmpeg)", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "ffmpeg-spec-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("kills a long render on abort, quickly", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const done = createFfmpegRunner("ffmpeg")([
      "-nostdin", "-f", "lavfi", "-i", "testsrc=size=640x360:duration=600",
      "-c:v", "libx264", path.join(dir, "long.mp4"),
    ], controller.signal);
    setTimeout(() => controller.abort(), 300);

    await expect(done).rejects.toThrow("ffmpeg aborted");
    expect(Date.now() - started).toBeLessThan(5000);
  }, 20_000);

  it("rejects a binary that doesn't exist", async () => {
    await expect(createFfmpegRunner(path.join(dir, "no-ffmpeg"))([]))
      .rejects.toThrow("ENOENT");
  });
});

describe("checkFfmpeg", () => {
  let dir: string;
  const fakeFfmpeg = async (filters: string) => {
    const file = path.join(dir, `ffmpeg-${Math.random()}`);
    await writeFile(file, [
      "#!/bin/sh",
      'if [ "$2" = "-filters" ]; then',
      `  printf ' ... %s  V->V  x\\n' ${filters}`,
      "else",
      "  printf ' V..... libx264  H.264\\n'",
      "fi",
    ].join("\n"));
    await chmod(file, 0o755);
    return file;
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "ffmpeg-check-spec-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("passes for the system ffmpeg", async () => {
    await expect(checkFfmpeg("ffmpeg")).resolves.toBeUndefined();
  });

  it("passes for an ffmpeg with xfade and libx264", async () => {
    await expect(checkFfmpeg(await fakeFfmpeg("scale xfade pad")))
      .resolves.toBeUndefined();
  });

  it("refuses an ffmpeg too old for xfade", async () => {
    await expect(checkFfmpeg(await fakeFfmpeg("scale pad xfadeish")))
      .rejects.toThrow("has no xfade");
  });

  it("says how to fix a missing ffmpeg", async () => {
    await expect(checkFfmpeg(path.join(dir, "missing")))
      .rejects.toThrow(/couldn't run .*install ffmpeg/);
  });
});
