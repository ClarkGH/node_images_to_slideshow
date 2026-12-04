import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildRenderArgs, CANVAS, type RenderPlan, TIMING,
} from "./renderArgs.ts";

const plan = (frames: string[], overrides: Partial<RenderPlan> = {}) => ({
  frames, output: "/job/video.mp4", canvas: CANVAS, timing: TIMING,
  ...overrides,
});

const valuesAfter = (args: string[], flag: string) =>
  args.flatMap((arg, i) => (arg === flag ? [args[i + 1] ?? ""] : []));

const graphOf = (args: string[]) =>
  valuesAfter(args, "-filter_complex")[0] ?? "";

describe("buildRenderArgs", () => {
  const three = ["/job/0001.jpg", "/job/0002.png", "/job/0003.jpg"];

  it("reads every input as a local still image, set before its -i", () => {
    const args = buildRenderArgs(plan(three));
    const inputs = args.flatMap((arg, i) => (arg === "-i" ? [i] : []));

    expect(inputs).toHaveLength(3);
    let from = 0;
    for (const at of inputs) {
      const options = args.slice(from, at);
      expect(options).toEqual(expect.arrayContaining([
        "-protocol_whitelist", "file", "-f", "image2",
        "-pattern_type", "none", "-loop", "1",
      ]));
      expect(valuesAfter(options, "-protocol_whitelist")).toEqual(["file"]);
      from = at + 2;
    }
  });

  it("takes the frames in order and writes the output last", () => {
    const args = buildRenderArgs(plan(three));

    expect(valuesAfter(args, "-i")).toEqual(three);
    expect(args.at(-1)).toBe("/job/video.mp4");
  });

  it("keeps every path out of the filter graph", () => {
    const args = buildRenderArgs(plan(three));

    for (const file of [...three, "/job/video.mp4"]) {
      expect(graphOf(args)).not.toContain(file);
      expect(args.filter((arg) => arg.includes(file))).toEqual([file]);
    }
  });

  it("keeps shell syntax in a name as one argument", () => {
    const odd = "/job/my photo $(rm -rf ~); `x` | y.jpg";

    expect(buildRenderArgs(plan([odd]))).toContain(odd);
  });

  it("fits and pads each frame to the canvas it's given", () => {
    const graph = graphOf(buildRenderArgs(
      plan(three, { canvas: { width: 360, height: 640 } }),
    ));

    for (const i of [0, 1, 2]) {
      expect(graph).toContain(
        `[${i}:v]scale=360:640:force_original_aspect_ratio=decrease,` +
          "pad=360:640:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,",
      );
    }
  });

  it("gives every frame the same rate and pixel format", () => {
    const graph = graphOf(buildRenderArgs(plan(three)));

    expect(graph.match(/fps=25,format=yuv420p\[f\d\]/g)).toHaveLength(3);
  });

  it("crossfades at whole-frame steps so the video is frames × seconds", () => {
    const args = buildRenderArgs(plan(three));

    expect(valuesAfter(args, "-t")).toEqual(["6", "6", "5"]);
    expect(graphOf(args)).toContain(
      "[f0][f1]xfade=transition=fade:duration=1:offset=5[x1];" +
        "[x1][f2]xfade=transition=fade:duration=1:offset=10[x2];" +
        "[x2]null[v]",
    );
  });

  it("uses no crossfade for one frame", () => {
    const args = buildRenderArgs(plan(["/job/0001.png"]));

    expect(valuesAfter(args, "-t")).toEqual(["5"]);
    expect(graphOf(args)).not.toContain("xfade");
    expect(graphOf(args)).toMatch(/\[f0\]null\[v\]$/);
  });

  it("chains many frames with offsets that add up", () => {
    const frames = Array.from({ length: 30 }, (_, i) => `/job/${i}.png`);
    const offsets = [...graphOf(buildRenderArgs(plan(frames)))
      .matchAll(/offset=(\d+)/g)].map((m) => Number(m[1]));

    expect(offsets)
      .toEqual(Array.from({ length: 29 }, (_, i) => (i + 1) * 5));
  });

  it("writes browser-ready H.264, silent, never overwriting", () => {
    const args = buildRenderArgs(plan(three));

    expect(valuesAfter(args, "-map")).toEqual(["[v]"]);
    expect(valuesAfter(args, "-c:v")).toEqual(["libx264"]);
    expect(valuesAfter(args, "-pix_fmt")).toEqual(["yuv420p"]);
    expect(valuesAfter(args, "-movflags")).toEqual(["+faststart"]);
    expect(args).toEqual(expect.arrayContaining(["-an", "-n", "-nostdin"]));
  });

  it.each<[string, Partial<RenderPlan>]>([
    ["no frames", { frames: [] }],
    ["a relative frame", { frames: ["-i.png"] }],
    ["a relative output", { output: "video.mp4" }],
    ["an odd side", { canvas: { width: 641, height: 360 } }],
    ["a zero side", { canvas: { width: 0, height: 360 } }],
    ["a fractional fps", { timing: { ...TIMING, fps: 24.5 } }],
    ["a crossfade as long as a frame",
      { timing: { ...TIMING, crossfadeSeconds: 5 } }],
    ["no crossfade", { timing: { ...TIMING, crossfadeSeconds: 0 } }],
    ["endless frames",
      { timing: { ...TIMING, secondsPerFrame: Infinity } }],
  ])("refuses %s", (_, overrides) => {
    expect(() => buildRenderArgs(plan(three, overrides)))
      .toThrow(RangeError);
  });
});

/* System ffmpeg on inputs it makes itself: the only proof the graph runs. */
describe("buildRenderArgs (real ffmpeg)", () => {
  let dir: string;
  /* Not spawnSync: it kills ffmpeg once stderr passes 1 MB, which hides
   * a spinning render behind a fast failure. */
  const render = (args: string[]) =>
    new Promise<{ code: number | null; stderr: string; ms: number }>(
      (resolve, reject) => {
        const started = Date.now();
        const child = spawn("ffmpeg", args, {
          stdio: ["ignore", "ignore", "pipe"], timeout: 20_000,
        });
        let stderr = "";
        child.stderr.on("data", (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-2000);
        });
        child.on("error", reject);
        child.on("close", (code) => {
          resolve({ code, stderr, ms: Date.now() - started });
        });
      },
    );
  const make = (name: string, size: string) => {
    const result = spawnSync("ffmpeg", [
      "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=${size}`,
      "-frames:v", "1", path.join(dir, name),
    ]);
    if (result.status !== 0) throw new Error(String(result.stderr));
    return path.join(dir, name);
  };
  const probe = (file: string) => {
    const result = spawnSync("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height,pix_fmt:format=duration",
      "-of", "json", file,
    ]);
    const json = JSON.parse(String(result.stdout)) as {
      streams: { codec_name: string; width: number; height: number;
        pix_fmt: string }[];
      format: { duration: string };
    };
    return { ...json.streams[0], duration: Number(json.format.duration) };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "render-args-spec-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("renders mixed shapes and formats into one H.264 video", async () => {
    const frames = [
      make("0001.jpg", "1920x1080"),
      make("0002.png", "720x1280"),
      make("0003.jpg", "1024x768"),
    ];
    const output = path.join(dir, "mixed.mp4");

    const result = await render(buildRenderArgs(plan(frames, { output })));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    const video = probe(output);
    expect(video).toMatchObject({
      codec_name: "h264", width: 640, height: 360, pix_fmt: "yuv420p",
    });
    expect(video.duration).toBeCloseTo(15, 0);
  }, 60_000);

  it("renders a single frame", async () => {
    const output = path.join(dir, "single.mp4");

    const result = await render(buildRenderArgs(
      plan([make("one.png", "160x90")], { output }),
    ));

    expect(result.code).toBe(0);
    expect(probe(output).duration).toBeCloseTo(5, 0);
  }, 60_000);

  it("never follows an HLS playlist named .png", async () => {
    let connections = 0;
    const server = net.createServer((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as net.AddressInfo;
    const playlist = path.join(dir, "playlist.png");
    await writeFile(playlist,
      `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n` +
        `http://127.0.0.1:${port}/x.ts\n#EXT-X-ENDLIST\n`);

    const result = await render(buildRenderArgs(plan(
      [make("good.png", "160x90"), playlist],
      { output: path.join(dir, "playlist.mp4") },
    )));
    await new Promise((resolve) => server.close(resolve));

    expect(result.code).not.toBe(0);
    expect(connections).toBe(0);
    expect(result.ms).toBeLessThan(10_000);
  }, 60_000);

  it("stops at once on a PNG header with a broken body", async () => {
    const good = make("whole.png", "320x180");
    const broken = path.join(dir, "broken.png");
    await writeFile(broken, (await readFile(good)).subarray(0, 200));

    const result = await render(buildRenderArgs(plan(
      [good, broken], { output: path.join(dir, "broken.mp4") },
    )));

    expect(result.code).not.toBe(0);
    expect(result.ms).toBeLessThan(10_000);
  }, 60_000);
});
