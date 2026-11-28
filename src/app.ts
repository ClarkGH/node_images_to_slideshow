// The Express app, without listening (server.ts does that), so tests can
// drive it in memory.
import { createReadStream } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import { DEFAULTS } from "./config.ts";
import { RenderFailed, toErrorResponse } from "./errors.ts";
import { type JobsContext, jobsRouter } from "./jobs.ts";
import { BODY_LIMIT_BYTES } from "./limits.ts";
import { fileNameFor } from "./names.ts";
import { type Render, renderWithVideoshow } from "./render.ts";
import { validateImages } from "./validate.ts";
import { withWorkDir } from "./workdir.ts";

type AppOptions = {
  /* The renderer; tests pass a fake. */
  render?: Render;
  /* The job store, queue and worker hookup. server.ts builds these (the
   * worker lives outside the app); without them there are no /jobs
   * routes, which keeps the old /slideshow specs simple. */
  jobs?: JobsContext;
  /* The one browser origin allowed to call the API (config). */
  allowedOrigin?: string;
};

/* On every response. no-store: videos and statuses are personal and
 * short-lived, so nothing along the way should keep a copy. No
 * Cross-Origin-Resource-Policy: same-origin would stop Shotlify's
 * <video> from loading the MP4 from this other origin. */
const SECURITY_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export const createApp = ({
  render = renderWithVideoshow,
  jobs,
  allowedOrigin = DEFAULTS.allowedOrigin,
}: AppOptions = {}): Express => {
  const app = express();
  app.disable("x-powered-by");
  /* First, so every answer has it, errors included: Shotlify can't read
   * why a request failed without it. A list, not a string: cors then
   * answers only that origin instead of sending it to everyone. It also
   * answers preflights, which upload-progress listeners trigger. */
  app.use(cors({
    origin: [allowedOrigin],
    methods: ["GET", "POST"],
    exposedHeaders: ["Location", "Retry-After"],
  }));
  app.use((_req, res, next) => {
    res.set(SECURITY_HEADERS);
    next();
  });
  if (jobs) app.use(jobsRouter(jobs));
  app.use(express.json({ limit: BODY_LIMIT_BYTES }));

  /* Checked first (validateImages): a rejected request never touches the
   * disk. Then the request works in its own folder (withWorkDir): images
   * saved under server-chosen names, rendered, and the MP4 streamed back.
   * The folder is removed once the last byte is sent, or when anything
   * fails. */
  app.post("/slideshow", async (req, res) => {
    const checked = validateImages(req.body);
    if (!checked.ok) {
      res.status(checked.status).json({
        error: checked.code,
        ...(checked.index === undefined ? {} : { index: checked.index }),
      });
      return;
    }

    await withWorkDir(async (dir) => {
      // The files in the order they arrived (not a folder listing).
      const files = await Promise.all(
        checked.images.map(async (image, i) => {
          const file = path.join(dir, fileNameFor(i, image.type));
          await writeFile(file, image.bytes);
          return file;
        }),
      );
      const output = path.join(dir, "slideshow.mp4");
      await render(files, output).catch((cause: unknown) => {
        throw new RenderFailed(cause);
      });

      const { size } = await stat(output);
      res.type("video/mp4").setHeader("Content-Length", size);
      await pipeline(createReadStream(output), res);
    });
  });

  /* Anything no route answered: the contract's JSON, not Express's HTML
   * page (which echoes the path back). */
  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  /* Every error ends here: the details go to the server log, the client
   * gets a status and a short code. If the video had already started,
   * the response can't change; Express's own handler closes it. */
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error(error);
      const { status, code } = toErrorResponse(error);
      res.status(status).json({ error: code });
    },
  );

  return app;
};
