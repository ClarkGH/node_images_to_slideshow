import path from "node:path";

import { isJobId } from "./job.ts";

/* Where a job's files live. The only place a job path is built, so a
 * move to object storage later changes one module, not the routes. */
export type JobPaths = {
  /* The job's own folder: <jobsDir>/<id> */
  dir: string;
  /* Uploaded frames, named by fileNameFor so they sort in order. */
  frames: string;
  /* The finished MP4. */
  video: string;
};

/* Refuses anything that isn't a job id, so nothing a client sends
 * (like "../../etc") can ever become part of a path. */
export const jobPaths = (jobsDir: string, id: string): JobPaths => {
  if (!isJobId(id)) throw new Error(`jobPaths: "${id}" isn't a job id`);
  const dir = path.join(jobsDir, id);
  return {
    dir,
    frames: path.join(dir, "frames"),
    video: path.join(dir, "slideshow.mp4"),
  };
};
