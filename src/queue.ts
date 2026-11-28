/* The line of jobs waiting to render. An interface, async from the
 * start, so a Redis/BullMQ version can replace the in-memory one. */

export type JobQueue = {
  /* Adds a job to the back. false when the queue is full. */
  enqueue: (id: string) => Promise<boolean>;
  /* The next waiting job, now counted as rendering; null if none wait. */
  take: () => Promise<string | null>;
  /* That job's render is over (done, failed or timed out). */
  finished: (id: string) => Promise<void>;
  /* How many jobs are waiting (not counting ones rendering). */
  depth: () => Promise<number>;
};

/* First in, first out. Full means one job rendering plus `cap` waiting,
 * so a cap of 0 still takes a job when nothing else is going on. */
export const createMemoryQueue = (cap: number): JobQueue => {
  const waiting: string[] = [];
  const rendering = new Set<string>();

  return {
    enqueue: (id) => {
      if (waiting.length + rendering.size > cap) {
        return Promise.resolve(false);
      }
      waiting.push(id);
      return Promise.resolve(true);
    },
    take: () => {
      const id = waiting.shift() ?? null;
      if (id !== null) rendering.add(id);
      return Promise.resolve(id);
    },
    finished: (id) => {
      rendering.delete(id);
      return Promise.resolve();
    },
    depth: () => Promise.resolve(waiting.length),
  };
};
