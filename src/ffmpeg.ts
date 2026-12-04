import {
  type ChildProcess, execFile, spawn, type SpawnOptions,
} from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type RunFfmpeg = (
  args: readonly string[],
  signal?: AbortSignal,
) => Promise<void>;

export type Spawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

/* ffmpeg can repeat one error thousands of times: keep only the end. */
const STDERR_KEEP_CHARS = 4000;

/* Rejects with ffmpeg's error output: for the server log, never a client.
 * On abort, ffmpeg is killed and the promise settles only once it has
 * exited, so the next render never overlaps this one. */
export const createFfmpegRunner = (
  ffmpegPath: string,
  spawnFn: Spawn = spawn,
): RunFfmpeg => (args, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("ffmpeg aborted before it started"));
      return;
    }
    const child = spawnFn(ffmpegPath, args, {
      shell: false,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      finish();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_KEEP_CHARS);
    });
    /* Node may or may not send "close" after "error" (a missing binary):
     * either can settle, once. */
    child.on("error", (error) => {
      settle(() => reject(error));
    });
    child.on("close", (code, exitSignal) => {
      if (signal?.aborted) {
        settle(() => reject(new Error("ffmpeg aborted")));
      } else if (code === 0) {
        settle(resolve);
      } else {
        const how = exitSignal ?? `exit ${code}`;
        settle(() => reject(
          new Error(`ffmpeg failed (${how}): ${stderr.trim()}`),
        ));
      }
    });
  });

const CHECK_TIMEOUT_MS = 10_000;

/* Each listing line is "<flags> <name> …". xfade needs ffmpeg 4.3+. */
const NEEDS = [
  { list: "-filters", name: "xfade" },
  { list: "-encoders", name: "libx264" },
];

/* Throws, for startup, if ffmpeg is missing or can't render. */
export const checkFfmpeg = async (ffmpegPath: string): Promise<void> => {
  for (const { list, name } of NEEDS) {
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(ffmpegPath, ["-hide_banner", list], {
        timeout: CHECK_TIMEOUT_MS,
      }));
    } catch (error) {
      throw new Error(
        `FFMPEG_PATH: couldn't run "${ffmpegPath}" (install ffmpeg, or ` +
          `point FFMPEG_PATH at it)`,
        { cause: error },
      );
    }
    const found = stdout.split("\n")
      .some((line) => line.trim().split(/\s+/)[1] === name);
    if (!found) {
      throw new Error(
        `FFMPEG_PATH: "${ffmpegPath}" has no ${name}; ffmpeg 4.3+ with ` +
          "libx264 is needed",
      );
    }
  }
};
