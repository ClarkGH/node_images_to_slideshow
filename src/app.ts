// The Express app, without listening (server.ts does that), so tests can
// drive it in memory. The routes are the job API (jobs.ts); the worker
// that renders lives outside the app.
import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import { DEFAULTS } from "./config.ts";
import { type JobsContext, jobsRouter } from "./jobs.ts";
import { musicRouter } from "./musicRoutes.ts";

type AppOptions = {
  /* The job store, queue and worker hookup; server.ts builds these. */
  jobs: JobsContext;
  /* The one browser origin allowed to call the API (config). */
  allowedOrigin?: string;
  /* The folder of the user's songs (config); null or unset: no /music. */
  musicDir?: string | null;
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
  jobs,
  allowedOrigin = DEFAULTS.allowedOrigin,
  musicDir = null,
}: AppOptions): Express => {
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
  app.use(jobsRouter(jobs));
  if (musicDir !== null) app.use(musicRouter(musicDir));

  /* Anything no route answered: the contract's JSON, not Express's HTML
   * page (which echoes the path back). */
  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  /* Anything that throws ends here: the details go to the server log,
   * the client gets "internal" and nothing else. If a video had already
   * started, the response can't change; Express's own handler closes it. */
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      console.error(error);
      res.status(500).json({ error: "internal" });
    },
  );

  return app;
};
