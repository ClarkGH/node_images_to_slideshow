# Claude's Rules and Regulations for node_images_to_slideshow

Portfolio project. Clark is the quality bottleneck on purpose: every line must be understood by him, so optimize for reviewability, not speed. When in doubt, ask.

This is the render API behind [Shotlify](https://github.com/ClarkGH/shotlify): images in, an MP4 slideshow out. Shotlify's browser calls it directly. TypeScript, run by Node's built-in type stripping (no build step).

## Where things live

- [README.md](README.md) - Clark's words. Never "fix" its wording; propose edits and ask.
- `src/` - the app. `app.ts` builds the Express app, `server.ts` only reads settings and listens, `config.ts` reads the environment.
- The current spike is local, in Shotlify's `.claude/spikes/`. Context only.

## Hard rules

Breaking one knowingly is Clark's call, never yours. Flag it instead.

- **pnpm only.** One-off tools run with `pnpm dlx`, never `npx`.
- **Erasable TypeScript only.** Node strips types and runs the file, so no `enum`, `namespace` or constructor parameter properties (`tsconfig` enforces it). Relative imports end in `.ts`.
- **Uploads are judged by their bytes**, never by file name or MIME type, and are saved under names the server chooses.
- **Never build a shell command from request data.** ffmpeg gets an argument list.
- **Errors sent to clients are short codes.** No stack traces, file paths or ffmpeg output.
- **Public files say what's protected, never limits, numbers, or known gaps.** Those stay in the local spike or in chat.
- **No music files in the repo.** Licensing.
- American spelling.

## Commands

- `pnpm start` - run the server (`PORT`, default 4000; Shotlify's dev server has 3000)
- `pnpm test` - vitest; specs are colocated `*.spec.ts`, HTTP through supertest on `createApp()`
- `pnpm typecheck` - `tsc`, no output files
- `pnpm lint` - ESLint flat config ([eslint.config.mjs](eslint.config.mjs)). No errors; keep it that way
- `pnpm smoke:docker` - builds the image's `test` stage and runs smoke inside it on one CPU, limited memory, no capabilities, read-only root ([docs/deploy.md](docs/deploy.md)). Run it for any change to the Dockerfile, dependencies or rendering
- `pnpm smoke` - starts the real server, worker and system ffmpeg (`FFMPEG_PATH`, default `ffmpeg`) with its own jobs folder: real frames go through upload → poll → video and must come back as a playable MP4; real-size phone photos must finish quickly; two jobs at once must each get their own video; bad input and traversal must get the right 4xx; a broken frame must fail fast; downloaded and expired jobs must be gone. The unit tests use a fake renderer, so this is the only check that a render works. Run it for any change to rendering or the job routes.

## What "done" means

`pnpm test` green, typecheck clean, lint with no errors, and `pnpm smoke` passing when rendering changed. Hooks enforce all four (`.claude/settings.json`). Logic that can break silently (validation, file names, ffmpeg arguments) goes in a module with no Express, with a spec. If a check is red and you can't fix it in-scope, stop and say why. Don't weaken, skip, or delete a check to get green.

Check a real render, not just the tests: the output should play.

## How we work

1. **Ask**: default. Explain, brainstorm, surface trade-offs. No edits.
2. **Plan**: when the approach isn't clear yet. Propose and wait for approval.
3. **Agent**: only once the context is all there and Clark has said go.

- Claude writes the seams (interfaces, types) and bodies; Clark reviews the seam in chat.
- One moving part per slice. Checks green before the next slice starts.
- Small diffs. No drive-by refactors, no speculative abstraction (YAGNI).
- After a slice, ask Clark questions about the why instead of supplying it. Don't write his reasoning for him.
- Docs edits: propose them, don't make them silently.
- Clark commits. Don't commit, and don't ask to.
- No parallel agents or worktrees writing code.
