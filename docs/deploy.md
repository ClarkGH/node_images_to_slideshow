# Deploy

The API ships as a container: one image with Node, ffmpeg and the app, nothing else. The same image runs locally and in production, and the smoke check runs inside it before it goes anywhere.

## What's in the image

| Stage | What it holds | Ships? |
|---|---|---|
| `deps` | pnpm and the production dependencies | No: only its `node_modules` is copied out |
| `runtime` | Node, ffmpeg from Debian, `node_modules`, `src/` (no specs) | **Yes** |
| `test` | `runtime` plus the smoke script | No: for checking `runtime` |

It runs as the unprivileged `node` user, with job folders in `/tmp/jobs`.

## Commands

```bash
docker build --target runtime -t slideshow-api .
docker run --rm -p 4000:4000 slideshow-api   # then point Shotlify at http://localhost:4000
pnpm smoke:docker                            # smoke inside the image, locked down
```

`pnpm smoke:docker` runs the full smoke check inside the image with one CPU, limited memory, no Linux capabilities, a read-only root filesystem and an in-memory `/tmp`: about what a small cloud instance gives it.

## Why it's built this way

| Choice | Why |
|---|---|
| Base image pinned by digest | A rebuild never changes Node or Debian by surprise. Patches arrive when the digest is updated on purpose, followed by `pnpm smoke:docker`. |
| ffmpeg from Debian, not a download | Current and patched with the distro; the server checks it at start-up. |
| pnpm left out of the final image | Fewer tools for anyone who gets in, and a smaller image. |
| Smoke in the image, on one CPU | The tests on a laptop can't show how fast real photos render on a small server, or whether the shipped ffmpeg works. |

## Updating the base image

1. `docker pull node:26-slim`, then copy its digest into the `Dockerfile`'s `NODE_IMAGE`.
2. `pnpm smoke:docker` must pass.
