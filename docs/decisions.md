# Decisions

Why the API is built the way it is. Each entry: what was chosen, what it beat, and why.

## Jobs, not one long request

**Chose:** upload → `202` with a job id → poll the status → fetch the video.
**Over:** one request that stays open until the video is ready.

A render takes seconds, sometimes many. A request held open that long ties up a connection, can time out at any proxy along the way, and can't be resumed after a page reload. A job id survives all of that, and the queue makes the server's limits explicit instead of letting renders pile up.

## Uploads as files, not text

**Chose:** `multipart/form-data`, one file per frame, streamed straight to disk.
**Over:** JSON with each image base64-encoded (the first version).

Base64 makes every image about a third larger, and a JSON body has to be read into memory whole before it can even be parsed. Multipart streams each frame to disk as it arrives, and size limits stop a too-big upload while it's still arriving. It also matches the browser: Shotlify's frames are already JPEG files, which go straight into a form.

## Frame order in the field names

**Chose:** `frame-000`, `frame-001`, … The names decide the order.
**Over:** the order the parts arrive in.

Order is the whole point of a slideshow, so it shouldn't depend on how a browser or proxy happens to send the parts. Gaps and repeats are refused (`invalid_order`) rather than guessed at.

## Every frame on one canvas

**Chose:** fit each frame onto the same landscape canvas, with black bars to fill.
**Over:** passing frames to ffmpeg as they are.

ffmpeg can't join frames of different shapes, so a 16:9 video capture next to a 4:3 phone photo (the most ordinary thing a user does) failed outright. Fitting each frame first fixes that.

## Run ffmpeg directly

**Chose:** build ffmpeg's argument list here, in one tested function, and run ffmpeg as one process per render.
**Over:** the videoshow and fluent-ffmpeg libraries.

videoshow started several ffmpeg processes and offered no way to stop them, so stopping a render meant hunting for processes by name. With processes we start ourselves, one at a time, stopping a render is one call, and every input gets the same safety flags.

## Two passes: fit each photo, then join

**Chose:** shrink each photo onto the canvas in its own short ffmpeg run, one after another, then join the small frames in a final run that reads each one once.
**Over:** one run that reads every full-size photo and repeats it for every video frame.

One run holds every full-size photo in memory at once, so its memory grows with both the number of photos and their size. Repeating a photo for every video frame also decoded it again every frame, which made a slideshow of ordinary phone photos far too slow on a small server. With two passes, memory holds one full-size photo at a time, and each photo is decoded once.

## ffmpeg from the system

**Chose:** use the ffmpeg installed on the machine (or in the container), checked at start-up.
**Over:** an ffmpeg downloaded as a package.

The packaged build was years old: too old for the crossfade filter, and behind on fixes to the code that reads uploaded images. A system ffmpeg is current, and the container pins its version.

## Judge uploads by their bytes

**Chose:** read each file's real type from its first bytes, and its picture size from its header, with a small parser written here.
**Over:** trusting the file name or MIME type; an image library.

A name or a MIME type is whatever the sender says. The first bytes aren't. Reading the size from the header means a small file that would unpack into an enormous picture is refused before anything decodes it. PNG and JPEG headers are simple enough that a small, fully tested parser beats adding a dependency.

## Names chosen by the server

**Chose:** each frame is saved as `0001.jpg`, `0002.png`, …, from its position and real type.
**Over:** keeping the uploaded file name.

Nothing the client sends ever becomes part of a path. Four digits keep alphabetical order the same as frame order.

## One render at a time, and say no early

**Chose:** a first-in, first-out queue, one render at a time, with a limit on how many wait. A full queue is refused before the upload is read.
**Over:** rendering everything at once.

ffmpeg uses the whole CPU and a lot of memory, so parallel renders on one server just make every job slower and risk running out of memory. Refusing early means nobody uploads a set of frames only to be told "busy".

## A time limit that really stops ffmpeg

**Chose:** past the limit, stop ffmpeg, mark the job `render_timeout`, and only then start the next job.
**Over:** marking the job failed and moving on.

Marking it failed while ffmpeg keeps running would leave two renders competing for the CPU, the exact thing the queue exists to prevent.

## Ready for Redis, not built for it

**Chose:** the job store and queue are interfaces with every method async, job records are plain JSON, and the worker is started by the server rather than inside the app. All of it is in memory today.
**Over:** adding Redis now; or writing in-memory code that would need rewriting later.

One server doesn't need Redis. But if the API ever runs on several servers, the code is shaped so that the store and queue can be swapped without touching the routes. What would actually change, in order:

```mermaid
flowchart LR
  a["1 · Shared storage<br/>frames and videos in object storage,<br/>served with signed links"]
  b["2 · Shared store and queue<br/>Redis behind the same interfaces"]
  c["3 · Safe job claiming<br/>each job taken by exactly one worker"]
  d["4 · Workers apart<br/>the worker as its own process"]
  a --> b --> c --> d
```

Storage comes first: a video on one server's disk is invisible to the others. That's a bigger change than the queue, which is why "just add Redis" isn't the whole answer.

## The contract is copied, and pinned

**Chose:** the API's responses are defined once ([contract.ts](../src/contract.ts)); Shotlify keeps a copy, and a JSON Schema version is committed in both repos with a test on each side.
**Over:** a shared package; or trusting that both sides agree.

A shared package between two repos means publishing and versioning for a handful of types. A copy is simpler, and the pinned schema turns drift into a failing test instead of a confusing bug in the browser.

The rule for "one origin" is copied the same way. `isOrigin` in [config.ts](../src/config.ts) checks `ALLOWED_ORIGIN`; Shotlify has the same function for the API address it puts in its Content Security Policy. Both repos test it with the same list of cases, so a change to one shows up as a mismatch.

## Nothing is kept

**Chose:** a job is deleted after its video is downloaded, when it expires, or at start-up if it's left over.
**Over:** keeping finished videos.

There are no accounts and no database; a user's video is theirs to save. Playing the video in the page doesn't delete it, because a `<video>` element fetches it in pieces, and a download that's cut off part way doesn't either.

## A failed job's video is "not found", not "not ready"

**Chose:** asking for the video of a failed job gets `404`.
**Over:** `409 not_ready`.

"Not ready" tells a client to keep waiting. A failed job will never have a video, so a polling client would wait forever.

## CORS for one exact origin

**Chose:** the allowed origin is passed to the CORS middleware as a list.
**Over:** a plain string, or a wildcard like `*.vercel.app`.

With a string, the middleware tells every caller "this origin is allowed", and leaves it to the browser to compare. With a list it checks first and only answers a match. A wildcard on a shared hosting domain would let anyone's site deployed there call the API.

## No Cross-Origin-Resource-Policy header

**Chose:** leave `Cross-Origin-Resource-Policy` unset.
**Over:** setting it to `same-origin`, which sounds safer.

Shotlify's `<video>` element loads the MP4 from the API's origin, which is a different origin from the page. `same-origin` would block exactly that.

## Errors are short codes

**Chose:** every error is a code from a fixed list, plus a frame index when one frame is at fault. The details go to the server log.
**Over:** error messages.

Messages tend to leak file paths and ffmpeg output, and they change. Codes are stable, so Shotlify can show its own wording for each one.

## TypeScript with no build step

**Chose:** Node runs the TypeScript files directly by stripping the types.
**Over:** compiling to JavaScript first.

One less step and one less folder of output. The cost: only TypeScript that can be stripped is allowed (no `enum`, for example), which the compiler settings enforce.
