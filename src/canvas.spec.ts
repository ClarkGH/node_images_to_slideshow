import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CANVAS, letterbox, letterboxArgs } from "./canvas.ts";
import { readDimensions, sniffType } from "./images.ts";

describe("letterboxArgs", () => {
  const args = letterboxArgs("/in/0001.jpg", "/out/canvas-0001.png");

  it("reads the input as a still image, from local files only", () => {
    expect(args).toEqual(expect.arrayContaining(["-f", "image2"]));
    const at = args.indexOf("-protocol_whitelist");
    expect(args[at + 1]).toBe("file");
    // Both come before the input they apply to.
    expect(at).toBeLessThan(args.indexOf("-i"));
    expect(args.indexOf("-f")).toBeLessThan(args.indexOf("-i"));
  });

  it("takes the input after -i and writes the output last", () => {
    expect(args[args.indexOf("-i") + 1]).toBe("/in/0001.jpg");
    expect(args.at(-1)).toBe("/out/canvas-0001.png");
  });

  it("fits, then pads to the canvas, centered", () => {
    const filter = args[args.indexOf("-vf") + 1];

    expect(filter).toBe(
      "scale=640:360:force_original_aspect_ratio=decrease," +
        "pad=640:360:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1",
    );
  });

  it("uses the canvas it's given", () => {
    const custom = letterboxArgs("a", "b", { width: 360, height: 640 });

    expect(custom[custom.indexOf("-vf") + 1])
      .toMatch(/^scale=360:640:.*pad=360:640:/);
  });

  it("never overwrites, never waits for input, writes one frame", () => {
    expect(args).toEqual(
      expect.arrayContaining(["-n", "-nostdin", "-frames:v", "1"]),
    );
  });

  it("keeps a path with spaces and shell syntax as one argument", () => {
    const odd = "/in/my photo $(rm -rf ~); `x`.jpg";

    expect(letterboxArgs(odd, "/out/o.png")).toContain(odd);
  });
});

/* The real bundled ffmpeg, on inputs it makes itself. */
describe("letterbox (real ffmpeg)", () => {
  let dir: string;
  const make = (name: string, size: string) => {
    const result = spawnSync(ffmpegInstaller.path, [
      "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=${size}`,
      "-frames:v", "1", path.join(dir, name),
    ]);
    if (result.status !== 0) throw new Error(String(result.stderr));
  };
  const sizeOf = async (file: string) => {
    const bytes = await readFile(file);
    const type = sniffType(bytes);
    return type && { type, ...readDimensions(bytes, type) };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "canvas-spec-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ["a 4:3 photo", "photo.jpg", "1024x768"],
    ["a portrait frame", "portrait.png", "720x1280"],
    ["a small image", "small.png", "160x90"],
    ["a 16:9 capture", "capture.jpg", "1920x1080"],
  ])("puts %s on the 640×360 canvas as a PNG", async (_, name, size) => {
    make(name, size);
    const output = path.join(dir, `out-${name}.png`);

    await letterbox(path.join(dir, name), output);

    expect(await sizeOf(output)).toEqual({
      type: "png", width: CANVAS.width, height: CANVAS.height,
    });
  });

  it("rejects a file ffmpeg can't read, with its reason", async () => {
    const fake = path.join(dir, "fake.jpg");
    await writeFile(fake, "not an image at all");

    await expect(letterbox(fake, path.join(dir, "fake-out.png")))
      .rejects.toThrow(/letterbox failed \(exit \d+\)/);
  });

  it("stops at once when told to, writing nothing", async () => {
    make("abort.png", "640x360");
    const output = path.join(dir, "abort-out.png");

    await expect(letterbox(path.join(dir, "abort.png"), output,
      AbortSignal.abort())).rejects.toThrow();
    expect(existsSync(output)).toBe(false);
  });

  it("treats shell syntax in a file name as just a name", async () => {
    const trap = path.join(dir, "evil $(touch pwned) `touch pwned2`.png");
    make("plain.png", "64x36");
    await writeFile(trap, await readFile(path.join(dir, "plain.png")));

    await letterbox(trap, path.join(dir, "trap-out.png"));

    expect(existsSync(path.join(dir, "trap-out.png"))).toBe(true);
    expect(existsSync(path.join(process.cwd(), "pwned"))).toBe(false);
    expect(existsSync(path.join(dir, "pwned"))).toBe(false);
  });
});
