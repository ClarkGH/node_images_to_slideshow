import {
  type ChildProcess, spawn, type SpawnOptions,
} from "node:child_process";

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
