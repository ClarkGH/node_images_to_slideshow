// Entry point: read the settings, build the job store, queue and worker,
// and listen. The worker is started here, not inside the app, so it can
// become its own process if the queue ever moves to Redis.
import { mkdirSync } from "node:fs";

import { createApp } from "./app.ts";
import { startSweeper, wipeOrphans } from "./cleanup.ts";
import { readConfig } from "./config.ts";
import { checkFfmpeg, createFfmpegRunner } from "./ffmpeg.ts";
import { checkMusicDir } from "./music.ts";
import { createMemoryQueue } from "./queue.ts";
import { createRender } from "./render.ts";
import { CANVAS, TIMING } from "./renderArgs.ts";
import { createMemoryStore } from "./store.ts";
import { startWorker } from "./worker.ts";

const config = readConfig(process.env);
await checkFfmpeg(config.ffmpegPath);
if (config.musicDir !== null) await checkMusicDir(config.musicDir);
mkdirSync(config.jobsDir, { recursive: true });
// Jobs live in memory, so any job folder on disk is from an earlier run.
const orphans = await wipeOrphans(config.jobsDir);
if (orphans.length > 0) {
  console.log(`Removed ${orphans.length} job folder(s) from an earlier run`);
}

const store = createMemoryStore();
const queue = createMemoryQueue(config.queueCap);
const worker = startWorker({
  store,
  queue,
  render: createRender({
    run: createFfmpegRunner(config.ffmpegPath),
    canvas: CANVAS,
    timing: TIMING,
  }),
  jobsDir: config.jobsDir,
  ttlMs: config.jobTtlMs,
  renderTimeoutMs: config.renderTimeoutMs,
});

startSweeper({ store, jobsDir: config.jobsDir });

const app = createApp({
  jobs: { store, queue, jobsDir: config.jobsDir, kick: worker.kick },
  allowedOrigin: config.allowedOrigin,
  musicDir: config.musicDir,
});

app.listen(config.port, () => {
  console.log(`Server listening at http://localhost:${config.port}`);
});
