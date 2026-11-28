/* Where jobs are kept. An interface, async from the start, so a Redis
 * version can replace the in-memory one without changing any caller. */
import { type Job } from "./job.ts";

export type JobStore = {
  /* Throws if a job with that id already exists. */
  create: (job: Job) => Promise<void>;
  get: (id: string) => Promise<Job | null>;
  /* Replaces a job's record. Throws if it doesn't exist. */
  save: (job: Job) => Promise<void>;
  /* Does nothing if it's already gone. */
  delete: (id: string) => Promise<void>;
  list: () => Promise<Job[]>;
};

/* Keeps each job as a JSON string, the way Redis would. Callers always
 * get their own copy, never a shared object, and anything that isn't
 * plain JSON shows up wrong right away instead of at the migration. */
export const createMemoryStore = (): JobStore => {
  const jobs = new Map<string, string>();
  const read = (text: string) => JSON.parse(text) as Job;

  return {
    create: (job) => {
      if (jobs.has(job.id)) {
        return Promise.reject(new Error(`job ${job.id} already exists`));
      }
      jobs.set(job.id, JSON.stringify(job));
      return Promise.resolve();
    },
    get: (id) => {
      const text = jobs.get(id);
      return Promise.resolve(text === undefined ? null : read(text));
    },
    save: (job) => {
      if (!jobs.has(job.id)) {
        return Promise.reject(new Error(`job ${job.id} doesn't exist`));
      }
      jobs.set(job.id, JSON.stringify(job));
      return Promise.resolve();
    },
    delete: (id) => {
      jobs.delete(id);
      return Promise.resolve();
    },
    list: () => Promise.resolve([...jobs.values()].map(read)),
  };
};
