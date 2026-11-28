# Jobs

A **job** is one slideshow being made: the frames that were uploaded, where the render has got to, and (once it's done) the video.

## The life of a job

```mermaid
stateDiagram-v2
  [*] --> queued: upload accepted
  queued --> rendering: the worker takes it
  rendering --> done: the video is written
  rendering --> failed: ffmpeg failed, or it ran too long
  done --> [*]: downloaded, or expired and swept
  failed --> [*]: expired and swept
```

| Status | Meaning | Who moves it on |
|---|---|---|
| `queued` | Frames are saved; waiting its turn | The worker, when it's next |
| `rendering` | ffmpeg is making the video | The worker, when ffmpeg finishes or the time limit hits |
| `done` | The video is ready | Nobody: it's final |
| `failed` | No video, and there won't be one. `error` says why: `render_failed` or `render_timeout` | Nobody: it's final |

No other change is allowed. Trying one (say, `done` back to `rendering`) throws an error, and a spec checks every combination.

## Expiry: when a job is gone

`done` and `failed` jobs get an **expiry time**. From that moment the job is treated as gone: asking about it gets `404 not_found`, even before its files are deleted. The **sweeper** runs regularly and deletes expired jobs, folder first, then the record.

A job is also deleted:

- **Right after its video is downloaded** (`?download=1`), but only when the whole file went out. Watching the video in the page never deletes it, and neither does a download that was cut off part way.
- **When the server starts**, if it's left over from an earlier run (jobs are kept in memory, so they don't survive a restart).

`queued` and `rendering` jobs never expire. A render can't be deleted out from under ffmpeg; the render time limit bounds those instead.

## The queue

Jobs render **one at a time, in the order they arrived**. ffmpeg uses the whole CPU, so two at once would just make both slower.

The queue holds the job rendering plus a limited number waiting. When it's full, a new upload gets `503 queue_full` with a `Retry-After` header, and it's refused *before* the upload is read, so nobody sends a whole set of frames only to be turned away.

## The time limit

Each render has a time limit. Past it, the worker stops ffmpeg, marks the job `failed` with `render_timeout`, and waits until ffmpeg has really stopped before starting the next job. Two renders never overlap, even when one is slow to die.

## What a job record holds

```text
id          a random UUID, never a counter
status      queued | rendering | done | failed
frameCount  how many frames it has
createdAt   when it was accepted
updatedAt   when its status last changed
expiresAt   when it's deleted (only once done or failed)
error       why it failed (only once failed)
```

Times are milliseconds since 1970, and "not set" is `null`. A record is plain JSON, so it could be stored in Redis as it is ([decisions.md](decisions.md#ready-for-redis-not-built-for-it)). Clients only ever see part of it: the id, status, error and expiry ([api.md](api.md)).

Code: [job.ts](../src/job.ts) (the record and its changes), [worker.ts](../src/worker.ts), [queue.ts](../src/queue.ts), [store.ts](../src/store.ts), [cleanup.ts](../src/cleanup.ts).
