/* The job routes: POST /jobs takes the frames (and a song) and queues a
 * render; GET /jobs/:id reports on it; GET /jobs/:id/video streams it. */
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import { type Request, type Response, Router } from "express";
import multer from "multer";

import { removeJob } from "./cleanup.ts";
import {
  type Health,
  type JobCreated,
  type JobStatusResponse,
  MUSIC_FIELD,
  type Settings,
} from "./contract.ts";
import { isExpired, isJobId, type Job, newJob } from "./job.ts";
import { type Limits, LIMITS } from "./limits.ts";
import {
  type AudioType,
  id3TagLength,
  SNIFF_BYTES,
  sniffAudio,
} from "./music.ts";
import { fileNameFor } from "./names.ts";
import { type JobPaths, jobPaths } from "./paths.ts";
import { type JobQueue } from "./queue.ts";
import { type JobStore } from "./store.ts";
import {
  checkFrameFields,
  isServerError,
  readSettings,
  type Rejection,
  retryAfterSeconds,
  uploadRejection,
} from "./upload.ts";
import { checkImage } from "./validate.ts";

export type JobsContext = {
  store: JobStore;
  queue: JobQueue;
  jobsDir: string;
  /* Tells the worker there's work (worker.kick). */
  kick: () => void;
  /* The clock; specs pass a fake. */
  now?: () => number;
  /* The real LIMITS; specs pass small ones. */
  limits?: Limits;
};

/* What GET /jobs/:id says about a job: the contract's shape, nothing
 * internal (no frame count, no timestamps but the expiry). */
export const toStatusResponse = (job: Job): JobStatusResponse => ({
  id: job.id,
  status: job.status,
  error: job.error,
  expiresAt: job.expiresAt,
});

/* The bytes where a song's audio starts, past any ID3 tag (sniffAudio). */
const readAudioStart = async (file: string): Promise<Uint8Array> => {
  const handle = await open(file, "r");
  const read = async (at: number, length: number) => {
    const { buffer, bytesRead } =
      await handle.read(Buffer.alloc(length), 0, length, at);
    return buffer.subarray(0, bytesRead);
  };
  try {
    const head = await read(0, SNIFF_BYTES);
    const tag = id3TagLength(head);
    return tag === 0 ? head : await read(tag, SNIFF_BYTES);
  } finally {
    await handle.close();
  }
};

/* Room for each part's multipart headers on top of the images. */
const PART_OVERHEAD_BYTES = 1024;

const send = (res: Response, rejection: Rejection) => {
  const { status, code, index } = rejection;
  res.status(status).json(index === undefined
    ? { error: code }
    : { error: code, index });
};

/* Room for the settings JSON, with plenty to spare. */
const MAX_SETTINGS_BYTES = 256;

type Received = { files: Express.Multer.File[]; fields: unknown };

/* multer, writing each part into `dir` under a throwaway name (renamed
 * once its content is known). Limits stop a too-big or too-long upload
 * while it streams, not after. */
const receive = (
  req: Request,
  res: Response,
  dir: string,
  limits: Limits,
): Promise<Received> =>
  new Promise((resolve, reject) => {
    multer({
      storage: multer.diskStorage({
        destination: dir,
        filename: (_req, _file, done) => done(null, `upload-${randomUUID()}`),
      }),
      limits: {
        /* + 1: the song. Its own size is checked once it's in. */
        files: limits.maxFrames + 1,
        /* + 2: the song and the settings. */
        parts: limits.maxFrames + 2,
        fields: 1,
        fieldSize: MAX_SETTINGS_BYTES,
        fileSize: Math.max(limits.maxImageBytes, limits.maxMusicBytes),
        fieldNameSize: 32,
      },
    }).any()(req, res, (error: unknown) => {
      if (error) reject(error instanceof Error ? error : new Error("upload"));
      else {
        resolve({
          files: Array.isArray(req.files) ? req.files : [],
          fields: req.body as unknown,
        });
      }
    });
  });

/* Checks the received files, then gives each its frame name. Returns a
 * rejection, or the frame count. */
const placeFrames = async (
  files: Express.Multer.File[],
  framesDir: string,
  limits: Limits,
): Promise<Rejection | number> => {
  const fields = checkFrameFields(
    files.map((file) => file.fieldname), limits.maxFrames);
  if (!fields.ok) return fields;

  // multer's cap is the larger of the image and song limits, so each
  // image's own limit is checked here, before the total.
  const tooBig = files.findIndex((file) => file.size > limits.maxImageBytes);
  if (tooBig !== -1) {
    return { status: 413, code: "image_too_large",
      index: fields.indexes[tooBig] ?? 0 };
  }

  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > limits.maxTotalBytes) {
    return { status: 413, code: "total_too_large" };
  }

  for (const [i, file] of files.entries()) {
    const index = fields.indexes[i] ?? 0;
    const image = checkImage(await readFile(file.path), limits.maxPixels);
    if (!image.ok) return { status: image.status, code: image.code, index };
    await rename(file.path,
      path.join(framesDir, fileNameFor(index, image.type)));
  }
  return files.length;
};

/* The song, if one was sent: checked by its bytes and saved under the
 * server's name for its real type. Returns that type, null for none, or
 * a rejection. */
const placeMusic = async (
  songs: Express.Multer.File[],
  names: Record<AudioType, string>,
  limits: Limits,
): Promise<Rejection | AudioType | null> => {
  const [song, ...extra] = songs;
  if (song === undefined) return null;
  if (extra.length > 0) return { status: 400, code: "bad_request" };
  if (song.size > limits.maxMusicBytes) {
    return { status: 413, code: "music_too_large" };
  }
  const type = sniffAudio(await readAudioStart(song.path));
  if (type === null) return { status: 400, code: "unsupported_music" };
  await rename(song.path, names[type]);
  return type;
};

const isRejection = (value: unknown): value is Rejection =>
  typeof value === "object" && value !== null && "code" in value;

type Placed = {
  frameCount: number;
  music: AudioType | null;
  settings: Settings;
};

/* Everything the upload held, checked and moved to where the worker
 * reads it. Cheapest first: the settings, then the one song, then the
 * frames. */
const placeUpload = async (
  { files, fields }: Received,
  paths: JobPaths,
  limits: Limits,
): Promise<Rejection | Placed> => {
  const settings = readSettings(fields);
  if (settings === null) return { status: 400, code: "bad_request" };
  const isSong = (file: Express.Multer.File) => file.fieldname === MUSIC_FIELD;
  const music = await placeMusic(files.filter(isSong), paths.music, limits);
  if (isRejection(music)) return music;
  const frameCount = await placeFrames(
    files.filter((file) => !isSong(file)), paths.frames, limits);
  if (isRejection(frameCount)) return frameCount;
  return { frameCount, music, settings };
};

export const jobsRouter = ({
  store,
  queue,
  jobsDir,
  kick,
  now = Date.now,
  limits = LIMITS,
}: JobsContext): Router => {
  const router = Router();
  const uploadLimit = limits.maxTotalBytes + limits.maxMusicBytes +
    (limits.maxFrames + 1) * PART_OVERHEAD_BYTES;

  /* Cheap refusals first, before a byte of upload is read: wrong kind of
   * body, declared too big, or nowhere to queue it. Then the upload goes
   * to its own job folder, which is deleted if anything is refused. */
  router.post("/jobs", async (req, res) => {
    if (!req.is("multipart/form-data")) {
      send(res, { status: 415, code: "unsupported_body" });
      return;
    }
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > uploadLimit) {
      send(res, { status: 413, code: "total_too_large" });
      return;
    }
    const full = async () => {
      res.setHeader("Retry-After",
        String(retryAfterSeconds(await queue.depth())));
      send(res, { status: 503, code: "queue_full" });
    };
    if (!(await queue.hasRoom())) {
      await full();
      return;
    }

    const id = randomUUID();
    const paths = jobPaths(jobsDir, id);
    await mkdir(paths.frames, { recursive: true });
    // The folder is removed before any refusal is sent, so a response
    // always means the request's work is over, nothing left mid-delete.
    const discard = () => rm(paths.dir, { recursive: true, force: true });

    let outcome: Rejection | "full" | Placed;
    try {
      const received = await receive(req, res, paths.frames, limits)
        .catch((error: unknown) => {
          if (isServerError(error)) throw error;
          return uploadRejection(error);
        });
      outcome = isRejection(received)
        ? received
        : await placeUpload(received, paths, limits);
      if (!isRejection(outcome)) {
        const { frameCount, music, settings } = outcome;
        await store.create(newJob(id, frameCount, now(), { music, settings }));
        // The queue may have filled while the frames uploaded.
        if (!(await queue.enqueue(id))) {
          await store.delete(id);
          outcome = "full";
        }
      }
    } catch (error) {
      await discard();
      throw error;
    }

    if (outcome !== "full" && !isRejection(outcome)) {
      kick();
      const body: JobCreated = { id, status: "queued" };
      res.status(202).location(`/jobs/${id}`).json(body);
      return;
    }
    await discard();
    if (outcome === "full") await full();
    else send(res, outcome);
  });

  /* A job a client may see: the id is checked first, so an id like
   * "../../x" never reaches the store or a path; an expired job counts
   * as gone even before the sweeper deletes it. */
  const findLive = async (id: string): Promise<Job | null> => {
    if (!isJobId(id)) return null;
    const job = await store.get(id);
    return job && !isExpired(job, now()) ? job : null;
  };
  const notFound = (res: Response) =>
    send(res, { status: 404, code: "not_found" });

  /* For uptime checks: up, and how many jobs wait. */
  router.get("/health", async (_req, res) => {
    const body: Health = { status: "ok", queueDepth: await queue.depth() };
    res.json(body);
  });

  router.get("/jobs/:id", async (req, res) => {
    const job = await findLive(req.params.id);
    if (!job) {
      notFound(res);
      return;
    }
    res.json(toStatusResponse(job));
  });

  /* The video: streamed by sendFile, which answers Range requests, so a
   * <video> element can seek. ?download=1 asks the browser to save it. A
   * failed job has no video and never will: 404, not "not ready". */
  router.get("/jobs/:id/video", async (req, res) => {
    const job = await findLive(req.params.id);
    if (!job || job.status === "failed") {
      notFound(res);
      return;
    }
    if (job.status !== "done") {
      send(res, { status: 409, code: "not_ready" });
      return;
    }

    const download = req.query.download === "1";
    await new Promise<void>((resolve) => {
      res.sendFile(jobPaths(jobsDir, job.id).video, {
        headers: {
          "Content-Type": "video/mp4",
          ...(download
            ? { "Content-Disposition": 'attachment; filename="slideshow.mp4"' }
            : {}),
        },
      }, (error) => {
        // Missing (a cleanup raced the request): 404. If the client left
        // mid-stream there's nobody to answer.
        if (error && !res.headersSent) notFound(res);
        // Saved: the whole file went out (200, not a 206 part) on a
        // download, so nothing is kept. Playback never deletes. Express
        // answers HEAD here too, with a 200 and no file: that keeps it.
        if (!error && download && req.method === "GET" &&
          res.statusCode === 200) {
          removeJob(store, jobsDir, job.id)
            .catch((cause: unknown) => {
              console.error(`couldn't remove job ${job.id}:`, cause);
            })
            .finally(resolve);
          return;
        }
        resolve();
      });
    });
  });

  return router;
};
