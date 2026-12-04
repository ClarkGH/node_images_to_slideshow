# Architecture

This API turns a set of images into an MP4 slideshow. [Shotlify](https://github.com/ClarkGH/shotlify)'s browser uploads the frames, then checks back until the video is ready and fetches it.

A render takes several seconds, too long to keep one request waiting. So the API works in **jobs**: the upload is answered right away with a job id, a worker renders in the background, and the browser asks about the job until it's done.

## The big picture

```mermaid
flowchart LR
  browser["Browser (Shotlify)"]

  subgraph api["API process"]
    routes["Routes<br/>jobs.ts"]
    checks["Checks<br/>upload.ts · validate.ts · images.ts"]
    store[("Job store<br/>store.ts")]
    queue[["Queue<br/>queue.ts"]]
    worker["Worker<br/>worker.ts"]
    renderer["Renderer<br/>render.ts"]
    sweeper["Sweeper<br/>cleanup.ts"]
  end

  disk[("Job folders on disk<br/>frames + slideshow.mp4")]
  ffmpeg["ffmpeg"]

  browser -- "upload, status, video" --> routes
  routes --> checks
  routes -- "save frames" --> disk
  routes -- "new job" --> store
  routes -- "add to line" --> queue
  worker -- "next job" --> queue
  worker -- "status" --> store
  worker --> renderer
  renderer --> ffmpeg
  ffmpeg -- "slideshow.mp4" --> disk
  routes -- "stream video" --> disk
  sweeper -- "delete old jobs" --> disk
  sweeper --> store
```

Two rules keep this simple:

- **The routes only create and read jobs.** They never render.
- **The worker is the only thing that moves a job forward** (waiting → rendering → done or failed). It renders one job at a time.

## One job, start to finish

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant R as Routes
  participant Q as Queue
  participant W as Worker
  participant F as ffmpeg
  participant D as Disk

  B->>R: POST /jobs (one file per frame)
  R->>R: queue full? body too big? (refuse before reading)
  R->>D: stream frames into a new job folder
  R->>R: check every frame's bytes, then rename it
  R->>Q: add the job, wake the worker
  R-->>B: 202 { id, status: "queued" }

  W->>Q: take the next job
  W->>F: fit each frame to the canvas, one at a time
  W->>F: join the fitted frames with crossfades
  F->>D: slideshow.mp4
  W->>W: job is "done" (and gets an expiry time)

  loop until done or failed
    B->>R: GET /jobs/:id
    R-->>B: { status }
  end

  B->>R: GET /jobs/:id/video
  R->>D: read slideshow.mp4
  R-->>B: the video (seekable)

  B->>R: GET /jobs/:id/video?download=1
  R-->>B: the video, as a file to save
  R->>D: delete the job: nothing is kept
```

If the browser never downloads the video, the sweeper deletes the job once it expires. Leftover job folders from an earlier run are deleted when the server starts.

## Where things live

| Area | File | What it does |
|---|---|---|
| Start-up | [server.ts](../src/server.ts) | Reads the settings, builds the store, queue and worker, cleans up old folders, listens |
| | [config.ts](../src/config.ts) | Reads and checks every setting from the environment |
| HTTP | [app.ts](../src/app.ts) | CORS, security headers, the JSON 404, the last-resort error handler |
| | [jobs.ts](../src/jobs.ts) | The routes: upload, status, video, health |
| The contract | [contract.ts](../src/contract.ts) | What every response looks like, and every error code. Shotlify keeps a copy |
| Checking uploads | [upload.ts](../src/upload.ts) | Which part is which frame, what upload errors mean |
| | [validate.ts](../src/validate.ts) | Judges one image by its bytes |
| | [images.ts](../src/images.ts) | Reads an image's real type and size from its first bytes |
| Jobs | [job.ts](../src/job.ts) | What a job is, and the only ways it can change |
| | [store.ts](../src/store.ts) | Where jobs are kept |
| | [queue.ts](../src/queue.ts) | The line of jobs waiting to render |
| | [worker.ts](../src/worker.ts) | Takes the next job and renders it, with a time limit |
| | [paths.ts](../src/paths.ts) | The only place a job's file paths are built |
| | [names.ts](../src/names.ts) | The name each frame is saved under |
| Rendering | [render.ts](../src/render.ts) | Turns the frames into the MP4 |
| | [renderArgs.ts](../src/renderArgs.ts) | Builds ffmpeg's argument list: canvas, crossfades, output |
| | [ffmpeg.ts](../src/ffmpeg.ts) | Runs ffmpeg and stops it on demand; checks it at start-up |
| Cleanup | [cleanup.ts](../src/cleanup.ts) | Deletes expired jobs, downloaded jobs, and leftovers at start-up |

## Reading the code

In this order, each file makes the next one easier:

1. [contract.ts](../src/contract.ts): what the API promises.
2. [job.ts](../src/job.ts): what a job is.
3. [jobs.ts](../src/jobs.ts): the routes, top to bottom.
4. [worker.ts](../src/worker.ts): how a job gets rendered.
5. [renderArgs.ts](../src/renderArgs.ts) and [ffmpeg.ts](../src/ffmpeg.ts): what rendering actually does.
6. [cleanup.ts](../src/cleanup.ts): how nothing is kept.

Every module with logic has a `.spec.ts` beside it; the spec is often the quickest way to see what a module is for.
