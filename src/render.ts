// Turns image files into an MP4. A function type, passed into the worker,
// so tests can use a fake and slice 6 can swap in its own ffmpeg pipeline.
import path from "node:path";

import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import ffmpeg from "fluent-ffmpeg";
import videoshow from "videoshow";

import { CANVAS, letterbox } from "./canvas.ts";
import { killProcessesUsing } from "./processes.ts";

/* Resolves once `output` is written; rejects if the render fails or
 * `signal` aborts. Images and output live in the job's own folder. */
export type Render = (
  images: string[],
  output: string,
  signal?: AbortSignal,
) => Promise<void>;

/* After an abort, how often to look for videoshow's ffmpeg again: some
 * of its steps start later, or don't name the job's folder at first. */
const KILL_RETRY_MS = 500;

const videoOptions = {
  fps: 25,
  loop: 5, // seconds.
  transition: true,
  transitionDuration: 1, // seconds.
  videoBitrate: 1024,
  videoCodec: "libx264",
  // Every frame is already this size (canvas.ts).
  size: `${CANVAS.width}x${CANVAS.height}`,
  format: "mp4",
  pixelFormat: "yuv420p",
};

// Set path to the ffmpeg binaries or break functionality.
ffmpeg.setFfmpegPath(ffmpegInstaller.path);
ffmpeg.setFfprobePath(ffprobeInstaller.path);

/* If videoshow hasn't reported back this long after an abort, its ffmpeg
 * is gone anyway: give up waiting. */
const ABORT_GRACE_MS = 10_000;

/* videoshow, stoppable from outside. On abort it keeps killing the job's
 * ffmpeg (killProcessesUsing) until videoshow reports the failure, so the
 * promise only settles once nothing of this render is still running. */
const runVideoshow = (
  frames: string[],
  output: string,
  signal?: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("render aborted before it started"));
      return;
    }
    const marker = path.dirname(output);
    let retry: ReturnType<typeof setInterval> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const settle = (finish: () => void) => {
      clearInterval(retry);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      finish();
    };
    const onAbort = () => {
      killProcessesUsing(marker);
      retry = setInterval(() => killProcessesUsing(marker), KILL_RETRY_MS);
      grace = setTimeout(() => {
        settle(() => reject(new Error("render aborted")));
      }, ABORT_GRACE_MS);
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    videoshow(frames, videoOptions)
      .save(output)
      .on("start", (command: string) => {
        console.log("ffMPEG slideshow process started:", command);
      })
      .on("error", (err: Error, _: unknown, stderr: string) => {
        console.error("Error:", err);
        console.error("ffMPEG StdError:", stderr);
        settle(() => reject(err));
      })
      .on("end", () => {
        settle(resolve);
      });
  });

/* Each frame onto the shared canvas (one at a time: up to 30 ffmpeg
 * processes at once would swamp a small server), then videoshow, silent.
 * Music is local-only and comes back later (spike flag 2); the old
 * hard-coded track was never in the repo, so every render failed. */
export const renderWithVideoshow: Render = async (images, output, signal) => {
  const dir = path.dirname(output);
  const framed: string[] = [];
  for (const [i, image] of images.entries()) {
    signal?.throwIfAborted();
    const name = `canvas-${String(i + 1).padStart(4, "0")}.png`;
    const file = path.join(dir, name);
    await letterbox(image, file, signal);
    framed.push(file);
  }
  await runVideoshow(framed, output, signal);
};
