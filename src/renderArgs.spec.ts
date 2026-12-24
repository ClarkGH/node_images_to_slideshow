import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { Transition } from "./contract.ts";
import {
  buildFitArgs, buildRenderArgs, CANVAS, FADE_OUT_SECONDS, type RenderPlan,
  TIMING,
} from "./renderArgs.ts";

const plan = (frames: string[], overrides: Partial<RenderPlan> = {}) => ({
  frames, output: "/job/video.mp4", canvas: CANVAS, timing: TIMING,
  transition: "fade" as const,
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
        "-pattern_type", "none",
      ]));
      expect(valuesAfter(options, "-protocol_whitelist")).toEqual(["file"]);
      from = at + 2;
    }
  });

  it("decodes each input once, never looping it", () => {
    const args = buildRenderArgs(plan(three));

    expect(args).not.toContain("-loop");
    expect(args).not.toContain("-t");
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

  it("gives every frame the same pixel format and rate", () => {
    const graph = graphOf(buildRenderArgs(plan(three)));

    expect(graph.match(/setsar=1,format=yuv420p,tpad=[^;]*,fps=25,/g))
      .toHaveLength(3);
  });

  it("crossfades at whole-frame steps so the video is frames × seconds", () => {
    const args = buildRenderArgs(plan(three));
    const holds = [...graphOf(args).matchAll(
      /stop_duration=(\d+),fps=25,trim=duration=(\d+)\[f\d\]/g,
    )].map((m) => [m[1], m[2]]);

    expect(holds).toEqual([["6", "6"], ["6", "6"], ["5", "5"]]);
    expect(graphOf(args)).toContain(
      "[f0][f1]xfade=transition=fade:duration=1:offset=5[x1];" +
        "[x1][f2]xfade=transition=fade:duration=1:offset=10[x2];" +
        "[x2]null[v]",
    );
  });

  it("uses the plan's transition and seconds per frame", () => {
    const args = buildRenderArgs(plan(three, {
      transition: "circleopen",
      timing: { ...TIMING, secondsPerFrame: 3 },
    }));

    expect(graphOf(args)).toContain(
      "[f0][f1]xfade=transition=circleopen:duration=1:offset=3[x1];" +
        "[x1][f2]xfade=transition=circleopen:duration=1:offset=6[x2];",
    );
  });

  it("uses no crossfade for one frame", () => {
    const args = buildRenderArgs(plan(["/job/0001.png"]));

    expect(graphOf(args)).toContain("trim=duration=5[f0]");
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

  describe("with music", () => {
    const song = { file: "/music/lullaby.mp3", type: "mp3" } as const;

    it("reads the song after the frames, forced to its sniffed type", () => {
      const args = buildRenderArgs(plan(three, { music: song }));
      const last = args.lastIndexOf("-i");

      expect(args[last + 1]).toBe(song.file);
      expect(args.slice(last - 6, last)).toEqual([
        "-protocol_whitelist", "file", "-f", "mp3", "-stream_loop", "-1",
      ]);
    });

    it("cuts the looped song to the video and fades out its end", () => {
      const graph = graphOf(buildRenderArgs(plan(three, { music: song })));

      expect(graph).toContain(
        `[3:a]atrim=duration=15,afade=t=out:st=${15 - FADE_OUT_SECONDS}:` +
          `d=${FADE_OUT_SECONDS}[a]`,
      );
      expect(graph).not.toContain(song.file);
    });

    it("maps the song as AAC instead of -an", () => {
      const args = buildRenderArgs(plan(three, { music: song }));

      expect(valuesAfter(args, "-map")).toEqual(["[v]", "[a]"]);
      expect(valuesAfter(args, "-c:a")).toEqual(["aac"]);
      expect(args).not.toContain("-an");
    });

    it("is silent with null music, same as none", () => {
      expect(buildRenderArgs(plan(three, { music: null })))
        .toEqual(buildRenderArgs(plan(three)));
    });

    it("refuses a relative song path", () => {
      expect(() => buildRenderArgs(plan(three, {
        music: { file: "-lullaby.mp3", type: "mp3" },
      }))).toThrow(RangeError);
    });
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
    ["an xfade name that isn't offered",
      { transition: "hblur" as Transition }],
    ["filter syntax as the transition",
      { transition: "fade:duration=9;[0:v]null" as Transition }],
  ])("refuses %s", (_, overrides) => {
    expect(() => buildRenderArgs(plan(three, overrides)))
      .toThrow(RangeError);
  });
});

describe("buildFitArgs", () => {
  const args = buildFitArgs("/job/frames/0001.jpg", "/job/canvas-0001.png",
    CANVAS);

  it("reads the input as one local still image, set before -i", () => {
    const options = args.slice(0, args.indexOf("-i"));

    expect(options).toEqual(expect.arrayContaining([
      "-protocol_whitelist", "file", "-f", "image2", "-pattern_type", "none",
      "-xerror", "-nostdin",
    ]));
    expect(args).not.toContain("-loop");
  });

  it("fits and pads to the canvas, one frame, never overwriting", () => {
    expect(valuesAfter(args, "-vf")).toEqual([
      "scale=640:360:force_original_aspect_ratio=decrease," +
        "pad=640:360:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1",
    ]);
    expect(valuesAfter(args, "-frames:v")).toEqual(["1"]);
    expect(args.at(-2)).toBe("-n");
  });

  it("takes the input after -i and writes the output last", () => {
    expect(valuesAfter(args, "-i")).toEqual(["/job/frames/0001.jpg"]);
    expect(args.at(-1)).toBe("/job/canvas-0001.png");
  });

  it.each([
    ["a relative input", "-y.jpg", "/job/out.png", CANVAS],
    ["a relative output", "/job/in.jpg", "out.png", CANVAS],
    ["an odd side", "/job/in.jpg", "/job/out.png", { width: 641, height: 360 }],
  ])("refuses %s", (_, input, output, canvas) => {
    expect(() => buildFitArgs(input, output, canvas)).toThrow(RangeError);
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

  it.each(Transition.options)("renders the %s transition", async (name) => {
    const output = path.join(dir, `${name}.mp4`);

    const result = await render(buildRenderArgs(plan(
      [make(`${name}-1.png`, "160x90"), make(`${name}-2.jpg`, "160x90")],
      { output, transition: name,
        timing: { ...TIMING, secondsPerFrame: 3 } },
    )));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(probe(output).duration).toBeCloseTo(6, 0);
  }, 60_000);

  it("renders a single frame", async () => {
    const output = path.join(dir, "single.mp4");

    const result = await render(buildRenderArgs(
      plan([make("one.png", "160x90")], { output }),
    ));

    expect(result.code).toBe(0);
    expect(probe(output).duration).toBeCloseTo(5, 0);
  }, 60_000);

  const tone = (name: string, seconds: number, codec: string) => {
    const result = spawnSync("ffmpeg", [
      "-loglevel", "error", "-f", "lavfi",
      "-i", `sine=frequency=440:duration=${seconds}`,
      "-c:a", codec, path.join(dir, name),
    ]);
    if (result.status !== 0) throw new Error(String(result.stderr));
    return path.join(dir, name);
  };
  const audioOf = (file: string) => {
    const result = spawnSync("ffprobe", [
      "-v", "error", "-select_streams", "a:0",
      "-show_entries", "stream=codec_name,duration", "-of", "json", file,
    ]);
    const json = JSON.parse(String(result.stdout)) as {
      streams: { codec_name: string; duration: string }[];
    };
    const stream = json.streams[0];
    return stream &&
      { codec: stream.codec_name, duration: Number(stream.duration) };
  };

  it.each([
    ["loops a song shorter than the video", "short.mp3", 3, "libmp3lame",
      "mp3"],
    ["cuts a song longer than the video", "long.mp3", 40, "libmp3lame",
      "mp3"],
    ["takes an Ogg song", "song.ogg", 4, "libvorbis", "ogg"],
  ] as const)("%s, to the video's length", async (_, name, seconds, codec,
    type) => {
    const frames = [make(`${name}-1.png`, "160x90"),
      make(`${name}-2.png`, "160x90"), make(`${name}-3.png`, "160x90")];
    const output = path.join(dir, `${name}.mp4`);

    const result = await render(buildRenderArgs(plan(frames, {
      output, music: { file: tone(name, seconds, codec), type },
    })));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(probe(output).duration).toBeCloseTo(15, 0);
    const audio = audioOf(output);
    expect(audio?.codec).toBe("aac");
    expect(audio?.duration).toBeCloseTo(15, 0);
  }, 60_000);

  it("never follows an HLS playlist named .mp3", async () => {
    let connections = 0;
    const server = net.createServer((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as net.AddressInfo;
    const playlist = path.join(dir, "playlist.mp3");
    await writeFile(playlist,
      `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n` +
        `http://127.0.0.1:${port}/x.ts\n#EXT-X-ENDLIST\n`);

    const result = await render(buildRenderArgs(plan(
      [make("tune.png", "160x90")],
      { output: path.join(dir, "playlist-song.mp4"),
        music: { file: playlist, type: "mp3" } },
    )));
    await new Promise((resolve) => server.close(resolve));

    expect(result.code).not.toBe(0);
    expect(connections).toBe(0);
    expect(result.ms).toBeLessThan(10_000);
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

  it("fits a 12 MP portrait photo onto the canvas as a PNG", async () => {
    const output = path.join(dir, "fit-photo.png");

    const result = await render(buildFitArgs(
      make("photo.jpg", "3024x4032"), output, CANVAS,
    ));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(probe(output))
      .toMatchObject({ codec_name: "png", width: 640, height: 360 });
  }, 60_000);

  it("fit refuses a playlist or a broken body at once", async () => {
    const playlist = path.join(dir, "fit-playlist.png");
    await writeFile(playlist,
      "#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n#EXT-X-ENDLIST\n");
    const broken = path.join(dir, "fit-broken.png");
    await writeFile(broken,
      (await readFile(make("fit-whole.png", "320x180"))).subarray(0, 200));

    for (const input of [playlist, broken]) {
      const result = await render(buildFitArgs(input,
        path.join(dir, `out-${path.basename(input)}`), CANVAS));
      expect(result.code).not.toBe(0);
      expect(result.ms).toBeLessThan(10_000);
    }
  }, 60_000);
});
