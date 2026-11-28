/* End-to-end check of the real server, real ffmpeg, real files: slice 1's
 * "done when". Starts `node src/server.ts` on a free port, then:
 * - 12 frames, PNG and JPEG, three shapes → a playable 640×360 MP4
 * - a text file renamed .jpg, malformed JSON, too many frames → a 4xx,
 *   each answered in time (no hangs)
 * - no work folders left behind
 *
 * Usage: pnpm smoke. Exit 0 = pass, 1 = a check failed, 2 = couldn't run. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";

const FRAMES = 12;
const SECONDS_PER_FRAME = 5;
/* Long enough for a slow render, short enough to catch a hang. */
const RENDER_TIMEOUT_MS = 120_000;
const REJECT_TIMEOUT_MS = 10_000;

/* Three shapes, both types: a capture, a phone photo, a portrait frame. */
const SHAPES = ["1280x720", "1024x768", "720x1280"];
const SOURCES = ["testsrc", "testsrc2", "smptebars"];

const failures: string[] = [];
const check = (ok: boolean, name: string, detail = "") => {
  const note = detail ? `  (${detail})` : "";
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${note}`);
  if (!ok) failures.push(name);
};

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("no port"));
      });
    });
  });

const ffmpeg = (args: string[]) => {
  const result = spawnSync(ffmpegInstaller.path,
    ["-loglevel", "error", ...args]);
  if (result.status !== 0) throw new Error(String(result.stderr));
};

const workFolders = async () =>
  (await readdir(os.tmpdir())).filter((name) => name.startsWith("slideshow-"));

const post = (url: string, body: string, timeoutMs: number) =>
  fetch(`${url}/slideshow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });

const errorCode = async (response: Response) =>
  ((await response.json()) as { error?: string }).error;

const main = async () => {
  const fixtures = await mkdtemp(path.join(os.tmpdir(), "smoke-"));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["src/server.ts"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let serverErrors = "";
  server.stderr.on("data", (chunk: Buffer) => {
    serverErrors += chunk.toString();
  });

  try {
    // Fixtures: 12 frames, alternating PNG and JPEG, cycling shapes.
    const files: string[] = [];
    for (let i = 0; i < FRAMES; i += 1) {
      const file = path.join(fixtures, `${i}.${i % 2 ? "jpg" : "png"}`);
      ffmpeg(["-f", "lavfi", "-i",
        `${SOURCES[i % 3]}=size=${SHAPES[i % 3]}`, "-frames:v", "1", file]);
      files.push(file);
    }
    const asDataUrls = async (list: string[]) =>
      Promise.all(list.map(async (file) =>
        `data:image/jpeg;base64,${(await readFile(file)).toString("base64")}`));

    // Wait for the server: any HTTP answer means it's listening.
    const started = Date.now();
    while (true) {
      try {
        await fetch(`${url}/`, { signal: AbortSignal.timeout(1000) });
        break;
      } catch {
        if (Date.now() - started > 15_000) {
          throw new Error(`server didn't start: ${serverErrors}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    const foldersBefore = await workFolders();

    // 1. The real render.
    const t0 = Date.now();
    const response = await post(url,
      JSON.stringify({ images: await asDataUrls(files) }), RENDER_TIMEOUT_MS);
    const took = Date.now() - t0;
    check(response.status === 200, "12 mixed frames → 200", `${took}ms`);
    check(response.headers.get("content-type") === "video/mp4",
      "sent as video/mp4");
    const video = path.join(fixtures, "out.mp4");
    await writeFile(video, Buffer.from(await response.arrayBuffer()));
    const probe = spawnSync(ffprobeInstaller.path, [
      "-v", "error", "-show_entries",
      "stream=codec_name,width,height:format=duration", "-of", "json", video,
    ]);
    const info = JSON.parse(String(probe.stdout || "{}")) as {
      streams?: { codec_name?: string; width?: number; height?: number }[];
      format?: { duration?: string };
    };
    const stream = info.streams?.[0];
    const duration = Number(info.format?.duration);
    check(probe.status === 0 && stream?.codec_name === "h264",
      "ffprobe reads an H.264 video", stream?.codec_name ?? "unreadable");
    check(stream?.width === 640 && stream.height === 360,
      "640×360 canvas", `${stream?.width}×${stream?.height}`);
    check(Math.abs(duration - FRAMES * SECONDS_PER_FRAME) <= 1,
      `about ${FRAMES * SECONDS_PER_FRAME}s long`, `${duration}s`);

    // 2. Bad input: a 4xx with the right code, quickly.
    const text = `data:image/jpeg;base64,${
      Buffer.from("I am a text file named photo.jpg").toString("base64")}`;
    const renamed = await post(url, JSON.stringify({ images: [text] }),
      REJECT_TIMEOUT_MS);
    check(renamed.status === 400 &&
      (await errorCode(renamed)) === "unsupported_type",
    "text file renamed .jpg → 400 unsupported_type");

    const malformed = await post(url, '{"images": [', REJECT_TIMEOUT_MS);
    check(malformed.status === 400 &&
      (await errorCode(malformed)) === "bad_json",
    "malformed JSON → 400 bad_json");

    const one = (await asDataUrls(files.slice(0, 1)))[0] ?? "";
    const tooMany = await post(url,
      JSON.stringify({ images: Array<string>(31).fill(one) }),
      REJECT_TIMEOUT_MS);
    check(tooMany.status === 413 &&
      (await errorCode(tooMany)) === "too_many_images",
    "31 frames → 413 too_many_images");

    // 3. Nothing left behind (cleanup can trail the response a little).
    await new Promise((resolve) => setTimeout(resolve, 300));
    const leftover = (await workFolders())
      .filter((name) => !foldersBefore.includes(name));
    check(leftover.length === 0, "no work folders left",
      leftover.join(", "));
  } finally {
    server.kill();
    await rm(fixtures, { recursive: true, force: true });
  }
};

main().then(
  () => {
    const count = failures.length;
    console.log(count
      ? `smoke: FAIL (${count} check${count > 1 ? "s" : ""})`
      : "smoke: pass");
    process.exit(failures.length ? 1 : 0);
  },
  (error: unknown) => {
    console.error("smoke: couldn't run:", error);
    process.exit(2);
  },
);
