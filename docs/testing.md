# Testing

Four layers, from fast and narrow to slow and real.

```mermaid
flowchart TB
  smoke["Smoke: the real server, worker and ffmpeg<br/>pnpm smoke"]
  real["Real ffmpeg on real files<br/>renderArgs, ffmpeg specs"]
  http["HTTP: the app in memory, with a fake renderer<br/>jobs, jobs.read, http, app specs"]
  pure["Pure logic: no network, no disk<br/>job, queue, store, images, validate, upload, names, contract, config specs"]
  smoke --- real --- http --- pure
```

| Layer | What it proves | Speed |
|---|---|---|
| **Pure logic** | The rules: a job's allowed changes, frame names, header parsing, every limit and its edge | Instant |
| **HTTP** | Each route answers right, through real HTTP (supertest) on the app in memory. Renders are faked, so these run without ffmpeg | Fast |
| **Real ffmpeg** | ffmpeg does what the code assumes: mixed shapes and formats become one video, a broken or disguised frame fails at once, a render really stops when told | Seconds |
| **Smoke** | The whole thing end to end: upload → poll → a playable video, real-size phone photos finishing quickly, two jobs at once, bad input, a broken frame, traversal, expiry and deletion | About 20 seconds |

The fake renderer is why the HTTP layer is fast, and also why smoke exists: only smoke proves a render actually works.

## Running them

```bash
pnpm test        # every spec
pnpm typecheck   # tsc, no output files
pnpm lint
pnpm smoke       # the real server, end to end
pnpm smoke:docker  # the same, inside the shipped image on one CPU
```

The local Claude Code hooks run tests, typecheck and lint before any work is called done, and smoke too whenever a file that can break rendering has changed.

## Checking the checks

A passing test only matters if it would fail when the code is wrong. So after writing specs, a bug is planted on purpose (an off-by-one, a removed check, the obvious shortcut) and the specs must fail; then it's reverted. A few things this caught:

- A spec that checked "nothing was deleted" right after a response, before the deletion it was guarding against could even happen.
- A spec for "refuse a full queue early" that would also have passed if the refusal came late, after the whole upload.
- A strict base64 check that overflowed the stack on a large, perfectly valid image, found by testing right at the size limit rather than just past it.
- Specs that ran ffmpeg with `spawnSync`, which stops a child once its error output passes a buffer limit. A render that would have retried a broken frame forever looked like a quick failure. The specs now run ffmpeg the way the server does, and ffmpeg is told to stop at its first error.

Specs sit beside the code they test (`job.ts` → `job.spec.ts`), so the spec is often the quickest way to see what a module is for.
