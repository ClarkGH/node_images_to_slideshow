# API

Four routes. Every response body is JSON except the video itself.

| Route | Answers |
|---|---|
| `POST /jobs` | `202` with the new job, or an error |
| `GET /jobs/:id` | `200` with the job's status, or `404` |
| `GET /jobs/:id/video` | `200`/`206` with the MP4, `409` if it isn't ready, or `404` |
| `GET /health` | `200` with how many jobs are waiting |

## POST /jobs

Uploads the frames and queues the render. The body is `multipart/form-data` with **one file per frame**, named by its position:

```text
frame-000   the first frame
frame-001   the second
…
```

The names, not the order the parts arrive in, decide the order of the slideshow. They must run from `frame-000` with no gaps or repeats. PNG and JPEG are accepted; the file's bytes decide its type, not its name.

```bash
curl -F frame-000=@first.png -F frame-001=@second.jpg http://localhost:4000/jobs
```

```json
{ "id": "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b", "status": "queued" }
```

The response also has a `Location: /jobs/<id>` header.

### A song (optional)

Add one more file named `music`, MP3 or Ogg, to give the video a soundtrack. Its bytes decide its type, like the frames. A short song loops to fill the video, and the end fades out. Without one, the video is silent.

```bash
curl -F frame-000=@first.png -F frame-001=@second.jpg -F music=@song.mp3 http://localhost:4000/jobs
```

### Settings (optional)

Add one text field named `settings` to choose how long each frame shows and how one frame turns into the next. It's JSON with both keys:

```json
{ "secondsPerFrame": 5, "transition": "fade" }
```

| Key | Allowed values |
|---|---|
| `secondsPerFrame` | `3`, `4`, `5`, `6`, `8` or `10` |
| `transition` | `fade`, `fadeblack`, `fadewhite`, `wipeleft`, `slideleft`, `circleopen`, `dissolve` or `pixelize` (ffmpeg's names) |

Without the field, the video uses the example's values: 5 seconds and a crossfade. The video runs frames × `secondsPerFrame`, transitions included. Anything else (a missing key, an extra key, a value not in the list) is `bad_request`.

```bash
curl -F frame-000=@first.png -F frame-001=@second.jpg \
  --form-string 'settings={"secondsPerFrame":3,"transition":"circleopen"}' \
  http://localhost:4000/jobs
```

## GET /jobs/:id

```json
{
  "id": "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b",
  "status": "done",
  "error": null,
  "expiresAt": 1795846000934
}
```

- `status` is `queued`, `rendering`, `done` or `failed` ([jobs.md](jobs.md)).
- `error` is `null`, or `render_failed` / `render_timeout` once `failed`.
- `expiresAt` is when the job will be deleted (milliseconds since 1970), or `null` until it's finished.

Poll it until the status is `done` or `failed`.

## GET /jobs/:id/video

Streams the MP4. It answers `Range` requests, so a `<video>` element can seek. Add `?download=1` to have the browser save it as `slideshow.mp4`. A completed download deletes the job: save it, or it's gone.

## GET /health

```json
{ "status": "ok", "queueDepth": 0 }
```

## Errors

Every error is `{ "error": "<code>" }`, plus `"index"` (the frame, counting from 0) when one frame is the problem. Never a message, a stack trace or ffmpeg's output.

| Status | Code | Meaning |
|---|---|---|
| 400 | `bad_request` | Not a usable upload (a part that isn't `frame-NNN` or `music`, more than one song, a text field other than `settings`, settings that aren't allowed, a broken body) |
| 400 | `no_images` | No frames at all |
| 400 | `invalid_order` | The frame names have a gap or a repeat |
| 400 | `unsupported_type` | A frame isn't a PNG or JPEG (`index` says which) |
| 400 | `unreadable_header` | A frame's header is broken (`index`) |
| 400 | `unsupported_music` | The song isn't an MP3 or Ogg |
| 413 | `too_many_images` | More frames than allowed |
| 413 | `image_too_large` | One frame is too big (`index`) |
| 413 | `total_too_large` | All the frames together are too big |
| 413 | `too_many_pixels` | A frame's picture is too large, read from its header (`index`) |
| 413 | `music_too_large` | The song is too big |
| 415 | `unsupported_body` | The body isn't `multipart/form-data` |
| 404 | `not_found` | No such job, it expired, or (for the video) it failed: there will never be a video |
| 409 | `not_ready` | The video isn't made yet; keep polling |
| 503 | `queue_full` | Too busy; try again after the `Retry-After` header's seconds |
| 500 | `internal` | Something unexpected; the server logs the details |

## Calling it from a browser

Only one origin may call the API from a browser (`ALLOWED_ORIGIN`, see [configuration.md](configuration.md)). JavaScript on that origin can read the `Location` and `Retry-After` headers. Error responses carry the same CORS headers, so the page can read why a request failed.

## The contract

[contract.ts](../src/contract.ts) defines every response above, and [contract.schema.json](../src/contract.schema.json) is the same thing as a JSON Schema. Shotlify keeps a copy of both files, and each repo has a test that fails if the two drift apart.

To change the contract: edit `contract.ts`, run `pnpm contract` to remake the JSON file, then copy both files to Shotlify.
