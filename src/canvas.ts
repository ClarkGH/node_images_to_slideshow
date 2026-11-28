/* Puts every frame on one canvas before the render: scaled down to fit,
 * keeping its shape, with black bars to fill. ffmpeg can't join frames
 * of different shapes, so a 16:9 video capture next to a 4:3 phone photo
 * failed before this. Landscape only for now; slice 6 adds portrait and
 * size choices. */
import { spawn } from "node:child_process";

import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";

export const CANVAS = { width: 640, height: 360 };

/* A frame that hangs ffmpeg mustn't hang the request. */
const LETTERBOX_TIMEOUT_MS = 30_000;

/* ffmpeg's arguments, as a list (never a shell string). Pure.
 * - protocol_whitelist file: ffmpeg may only open local files, so a
 *   crafted image can't point it at a URL.
 * - -f image2: read the input as a still image, nothing else.
 * - scale … decrease, then pad: fit inside the canvas, then center it on
 *   black. setsar=1 keeps pixels square. */
export const letterboxArgs = (
  input: string,
  output: string,
  canvas: { width: number; height: number } = CANVAS,
): string[] => {
  const { width: w, height: h } = canvas;
  return [
    "-nostdin",
    "-hide_banner",
    "-loglevel", "error",
    "-protocol_whitelist", "file",
    "-f", "image2",
    "-i", input,
    "-vf",
    `scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`,
    "-frames:v", "1",
    "-n",
    output,
  ];
};

/* Runs ffmpeg on one frame. Rejects with ffmpeg's error output (for the
 * server log) if it fails or runs past the timeout, or as soon as
 * `signal` aborts (ffmpeg is killed). */
export const letterbox = (
  input: string,
  output: string,
  signal?: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(ffmpegInstaller.path, letterboxArgs(input, output), {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: LETTERBOX_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else {
        reject(new Error(
          `letterbox failed (${signal ?? `exit ${code}`}): ${stderr.trim()}`,
        ));
      }
    });
  });
