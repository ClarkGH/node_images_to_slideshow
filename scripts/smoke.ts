/* End-to-end check of the job API: the real server, worker and ffmpeg
 * on real files, with its own jobs folder and a short TTL. Slice 2's
 * "done when", plus the basics:
 * - 12 frames (PNG and JPEG, three shapes) → 202 → poll → a playable
 *   640×360 MP4
 * - six real-size phone photos (12 MP, both orientations) finish quickly:
 *   each is decoded once, not once per video frame
 * - two jobs at once each come back as their own video
 * - bad input → the right 4xx, quickly; no route → JSON 404
 * - a frame that passes the header check but can't be decoded → the job
 *   fails quickly (render_failed), instead of ffmpeg spinning
 * - not-a-uuid and a raw ../ traversal → 404, the jobs folder untouched
 * - a finished job is gone after its TTL, and right after a download
 *
 * Usage: pnpm smoke. Exit 0 = pass, 1 = a check failed, 2 = couldn't run. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import { frameField } from "../src/contract.ts";

/* The same ffmpeg the server will use. */
const FFMPEG = process.env.FFMPEG_PATH?.trim() || "ffmpeg";

const SECONDS_PER_FRAME = 5;
const TTL_SECONDS = 5;
const RENDER_TIMEOUT_MS = 120_000;
const REJECT_TIMEOUT_MS = 10_000;
/* Decoding every photo once per video frame took longer than this. */
const PHOTOS_TIMEOUT_MS = 15_000;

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
  const result = spawnSync(FFMPEG, ["-loglevel", "error", ...args]);
  if (result.status !== 0) throw new Error(String(result.stderr));
};

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

const main = async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "smoke-"));
  const jobsDir = path.join(work, "jobs");
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      JOBS_DIR: jobsDir,
      JOB_TTL_SECONDS: String(TTL_SECONDS),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let serverErrors = "";
  server.stderr.on("data", (chunk: Buffer) => {
    serverErrors += chunk.toString();
  });

  /* Frames on disk: alternating PNG and JPEG, cycling shapes. */
  const makeFrames = (count: number, tag: string) => {
    const files: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const file = path.join(work, `${tag}-${i}.${i % 2 ? "jpg" : "png"}`);
      ffmpeg(["-f", "lavfi", "-i",
        `${SOURCES[i % 3]}=size=${SHAPES[i % 3]}`, "-frames:v", "1", file]);
      files.push(file);
    }
    return files;
  };

  const makePhotos = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const file = path.join(work, `photo-${i}.jpg`);
      ffmpeg(["-f", "lavfi", "-i",
        `testsrc2=size=${i % 2 ? "3024x4032" : "4032x3024"}`,
        "-frames:v", "1", "-q:v", "3", file]);
      return file;
    });

  /* POST /jobs with files as frame-000, frame-001, … unless `fields`
   * names them differently. */
  const upload = async (files: string[], fields?: string[]) => {
    const form = new FormData();
    for (const [i, file] of files.entries()) {
      form.append(fields?.[i] ?? frameField(i),
        new Blob([await readFile(file)]), path.basename(file));
    }
    return fetch(`${url}/jobs`, {
      method: "POST", body: form,
      signal: AbortSignal.timeout(REJECT_TIMEOUT_MS),
    });
  };

  const status = async (id: string) => {
    const response = await fetch(`${url}/jobs/${id}`);
    return { code: response.status, body: await response.json() as {
      status?: string; error?: string; } };
  };

  const waitDone = async (id: string) => {
    const started = Date.now();
    while (Date.now() - started < RENDER_TIMEOUT_MS) {
      const { body } = await status(id);
      if (body.status === "done" || body.status === "failed") {
        return body.status;
      }
      await sleep(250);
    }
    return "timed out";
  };

  /* The video's codec, size and length, via ffprobe. */
  const probe = async (id: string, query = "") => {
    const response = await fetch(`${url}/jobs/${id}/video${query}`);
    const file = path.join(work, `${id}.mp4`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
    const result = spawnSync("ffprobe", [
      "-v", "error", "-show_entries",
      "stream=codec_name,width,height:format=duration", "-of", "json", file,
    ]);
    const info = JSON.parse(String(result.stdout || "{}")) as {
      streams?: { codec_name?: string; width?: number; height?: number }[];
      format?: { duration?: string };
    };
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      codec: info.streams?.[0]?.codec_name,
      size: `${info.streams?.[0]?.width}×${info.streams?.[0]?.height}`,
      seconds: Number(info.format?.duration),
    };
  };

  /* A raw request: fetch would tidy "../" out of the path first. */
  const rawGet = (rawPath: string) =>
    new Promise<{ code: number; body: string }>((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: rawPath }, (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        res.on("end", () => resolve({ code: res.statusCode ?? 0, body }));
      }).on("error", reject);
    });

  const idOf = async (response: Response) =>
    ((await response.json()) as { id: string }).id;

  try {
    const twelve = makeFrames(12, "twelve");
    const two = makeFrames(2, "two");
    const three = makeFrames(3, "three");

    // Wait for the server: any HTTP answer means it's listening.
    const started = Date.now();
    while (true) {
      try {
        await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
        break;
      } catch {
        if (Date.now() - started > 15_000) {
          throw new Error(`server didn't start: ${serverErrors}`);
        }
        await sleep(200);
      }
    }

    // 1. The real flow, 12 mixed frames.
    const t0 = Date.now();
    const created = await upload(twelve);
    const id = await idOf(created);
    check(created.status === 202 &&
      created.headers.get("location") === `/jobs/${id}`,
    "12 mixed frames → 202 + Location");
    const outcome = await waitDone(id);
    check(outcome === "done", "the job finishes", `${Date.now() - t0}ms`);
    const video = await probe(id);
    check(video.status === 200 && video.type === "video/mp4" &&
      video.codec === "h264", "the video is an H.264 MP4");
    check(video.size === "640×360", "640×360 canvas", video.size);
    check(Math.abs(video.seconds - 12 * SECONDS_PER_FRAME) <= 1,
      "about 60s long", `${video.seconds}s`);

    // 1b. Real photo sizes.
    const tPhotos = Date.now();
    const photosId = await idOf(await upload(makePhotos(6)));
    const photosOutcome = await waitDone(photosId);
    const photosMs = Date.now() - tPhotos;
    const photosVideo = await probe(photosId);
    check(photosOutcome === "done" && photosVideo.size === "640×360" &&
      Math.abs(photosVideo.seconds - 6 * SECONDS_PER_FRAME) <= 1 &&
      photosMs < PHOTOS_TIMEOUT_MS,
    "six 12 MP photos → a 30s video, quickly", `${photosMs}ms`);

    // 2. Two jobs at once: each its own video.
    const [a, b] = await Promise.all([upload(two), upload(three)]);
    const [idA, idB] = [await idOf(a), await idOf(b)];
    const [doneA, doneB] = await Promise.all([waitDone(idA),
      waitDone(idB)]);
    const [videoA, videoB] = await Promise.all([probe(idA), probe(idB)]);
    check(doneA === "done" && doneB === "done" &&
      Math.abs(videoA.seconds - 2 * SECONDS_PER_FRAME) <= 1 &&
      Math.abs(videoB.seconds - 3 * SECONDS_PER_FRAME) <= 1,
    "two jobs at once each get their own video",
    `${videoA.seconds}s and ${videoB.seconds}s`);

    // 3. Bad input: the right 4xx, quickly.
    const text = path.join(work, "photo.jpg");
    await writeFile(text, "I am a text file named photo.jpg");
    const renamed = await upload([text]);
    check(renamed.status === 400 &&
      ((await renamed.json()) as { error: string }).error ===
        "unsupported_type", "text file renamed .jpg → 400 unsupported_type");
    const gap = await upload(two, [frameField(0), frameField(2)]);
    check(gap.status === 400 &&
      ((await gap.json()) as { error: string }).error === "invalid_order",
    "a gap in the frames → 400 invalid_order");
    const json = await fetch(`${url}/jobs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images: [] }),
    });
    check(json.status === 415, "a JSON body → 415 unsupported_body");
    const old = await fetch(`${url}/slideshow`, { method: "POST" });
    check(old.status === 404, "the old /slideshow is gone → 404");
    const broken = path.join(work, "broken.png");
    const whole = twelve[0] ?? "";
    await writeFile(broken, (await readFile(whole)).subarray(0, 200));
    const tBroken = Date.now();
    const brokenId = await idOf(await upload([whole, broken]));
    const brokenOutcome = await waitDone(brokenId);
    const brokenMs = Date.now() - tBroken;
    check(brokenOutcome === "failed" &&
      (await status(brokenId)).body.error === "render_failed" &&
      brokenMs < REJECT_TIMEOUT_MS,
    "an undecodable frame → render_failed, quickly", `${brokenMs}ms`);

    // 4. Traversal: 404, and the jobs folder untouched.
    const before = (await readdir(jobsDir)).sort().join();
    const notId = await rawGet("/jobs/not-a-uuid");
    const raw = await rawGet("/jobs/../../etc/passwd/video");
    check(notId.code === 404 && notId.body === '{"error":"not_found"}',
      "/jobs/not-a-uuid → 404 JSON");
    check(raw.code === 404 && raw.body === '{"error":"not_found"}',
      "raw /jobs/../../etc/passwd/video → 404 JSON");
    check((await readdir(jobsDir)).sort().join() === before,
      "the jobs folder is untouched");

    // 5. Gone after a download, then gone after the TTL.
    const saved = await probe(idA, "?download=1");
    await sleep(200);
    const afterDownload = await status(idA);
    check(saved.status === 200 && afterDownload.code === 404 &&
      !(await readdir(jobsDir)).includes(idA),
    "downloaded → job and folder gone");
    await sleep((TTL_SECONDS + 1) * 1000);
    const expired = await status(idB);
    check(expired.code === 404, `finished job gone after its TTL`,
      `${TTL_SECONDS}s`);
  } finally {
    server.kill();
    await rm(work, { recursive: true, force: true });
  }
};

main().then(
  () => {
    const count = failures.length;
    console.log(count
      ? `smoke: FAIL (${count} check${count > 1 ? "s" : ""})`
      : "smoke: pass");
    process.exit(count ? 1 : 0);
  },
  (error: unknown) => {
    console.error("smoke: couldn't run:", error);
    process.exit(2);
  },
);
