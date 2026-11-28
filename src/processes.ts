/* Stopgap until slice 6: videoshow runs several ffmpeg processes and
 * gives no way to stop them. On a render timeout, this kills every
 * process whose command line mentions the job's own folder, which only
 * that job's ffmpeg does. Slice 6 spawns ffmpeg itself and kills it
 * directly, and this file goes. */
import { execFileSync } from "node:child_process";

/* PIDs of processes whose command line contains `marker`, never this
 * process itself. `ps` works on Linux and macOS. */
export const processesUsing = (marker: string): number[] => {
  const listing = execFileSync("ps", ["-eo", "pid=,args="], {
    encoding: "utf8",
  });
  return listing
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .filter(([, , args]) => args?.includes(marker) ?? false)
    .map(([, pid]) => Number(pid))
    .filter((pid) => pid !== process.pid);
};

/* Sends SIGKILL to each; returns how many were found. A process that
 * already exited is skipped. */
export const killProcessesUsing = (marker: string): number => {
  const pids = processesUsing(marker);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It finished on its own between the listing and now.
    }
  }
  return pids.length;
};
