import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { killProcessesUsing, processesUsing } from "./processes.ts";

/* Real processes: a sleeping Node child whose command line carries a
 * marker, the way videoshow's ffmpeg carries the job's folder. */
const children: ReturnType<typeof spawn>[] = [];
const sleeper = (marker: string) => {
  const child = spawn(process.execPath,
    ["-e", "setTimeout(() => {}, 60000)", marker], { stdio: "ignore" });
  children.push(child);
  return child;
};
const exited = (child: ReturnType<typeof spawn>) =>
  new Promise<NodeJS.Signals | null>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(child.signalCode);
    } else {
      child.once("exit", (_code, signal) => resolve(signal));
    }
  });

afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

describe("processesUsing", () => {
  it("finds a process by text on its command line", async () => {
    const marker = `/tmp/slideshow-jobs/${randomUUID()}`;
    const child = sleeper(marker);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(processesUsing(marker)).toEqual([child.pid]);
  });

  it("finds nothing for text no process has", () => {
    expect(processesUsing(`nothing-uses-${randomUUID()}`)).toEqual([]);
  });

  it("never lists this process itself", () => {
    // This process's own arguments mention vitest; it must not be listed.
    expect(processesUsing("vitest")).not.toContain(process.pid);
  });
});

describe("killProcessesUsing", () => {
  it("kills the marked process and leaves others alone", async () => {
    const marker = `/tmp/slideshow-jobs/${randomUUID()}`;
    const target = sleeper(marker);
    const bystander = sleeper(`/tmp/slideshow-jobs/${randomUUID()}`);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(killProcessesUsing(marker)).toBe(1);

    expect(await exited(target)).toBe("SIGKILL");
    expect(bystander.exitCode).toBeNull();
    expect(bystander.signalCode).toBeNull();
  });

  it("does nothing, quietly, when nothing matches", () => {
    expect(killProcessesUsing(`nothing-uses-${randomUUID()}`)).toBe(0);
  });
});
