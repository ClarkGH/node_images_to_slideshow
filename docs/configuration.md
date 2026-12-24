# Configuration

## What you need

- **Node 26** and **pnpm**. The TypeScript runs directly; there's no build step.
- **ffmpeg 4.3 or newer, with libx264,** installed on the machine (`sudo apt install ffmpeg`, `brew install ffmpeg`). The server checks it at start-up and stops with a message if it's missing or too old.

```bash
pnpm install
pnpm start
```

The server listens on port 4000 by default (Shotlify's dev server uses 3000).

No ffmpeg on the machine? Run it in Docker instead, which brings its own: see [deploy.md](deploy.md).

## Settings

Every setting comes from an environment variable and has a safe local default (the defaults are in [config.ts](../src/config.ts)). Each is checked when the server starts: a bad value stops it with a message naming the setting, rather than letting it run with a surprise.

| Variable | What it controls | Rules |
|---|---|---|
| `PORT` | The port to listen on | A whole number, 1–65535 |
| `ALLOWED_ORIGIN` | The one browser origin allowed to call the API (CORS) | Exactly one `http(s)` origin, like `https://shotlify.example.com`: no wildcard, path, trailing slash or list |
| `JOBS_DIR` | Where each job's folder lives | An absolute folder, not the root. Job folders left in it from an earlier run are deleted at start-up; anything else is left alone |
| `JOB_TTL_SECONDS` | How long a finished job (and its video) is kept if nobody downloads it | A whole number of seconds |
| `QUEUE_CAP` | How many jobs may wait while one renders; past it, uploads get `503 queue_full` | A whole number; `0` means one job at a time and none waiting |
| `RENDER_TIMEOUT_SECONDS` | How long a render may run before it's stopped (`render_timeout`) | A whole number of seconds |
| `FFMPEG_PATH` | Which ffmpeg to run | A command name found on the `PATH` (the default is `ffmpeg`), or an absolute path |
| `MAX_FRAMES` | How many frames one slideshow may have; past it, uploads get `413 too_many_images` | A whole number, 1–999 |
| `VIDEO_SIZE` | The video's width and height | One of `640x360`, `1280x720` or `1920x1080` |

`pnpm start` also reads a `.env` file in the project folder, if there is one (it's gitignored), so local settings can live there instead of on the command line. One `NAME=value` per line:

```bash
VIDEO_SIZE=1280x720
```

## Running it with Shotlify locally

Shotlify's dev server is on `http://localhost:3000`, which is also the default `ALLOWED_ORIGIN`, so the API needs no settings. Shotlify needs to know where the API is: without `NEXT_PUBLIC_RENDER_API_URL`, its Create button stays off.

```bash
# in node_images_to_slideshow
pnpm start

# in shotlify: add this line to .env.local once
#   NEXT_PUBLIC_RENDER_API_URL="http://localhost:4000"
pnpm dev
```

Pointing the API at a different front end:

```bash
ALLOWED_ORIGIN=https://shotlify.example.com pnpm start
```
