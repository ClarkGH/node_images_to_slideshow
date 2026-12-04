# Security

What's protected, and where. Every input from outside is treated as untrusted until a check has passed it.

```mermaid
flowchart LR
  subgraph outside["From outside (untrusted)"]
    body["Upload body"]
    fields["Part names"]
    files["File contents"]
    ids["Job id in the URL"]
    origin["Origin header"]
  end

  subgraph checks["Checks"]
    early["Kind and size of body,<br/>room in the queue"]
    limits["Size and count limits<br/>while it streams"]
    order["frame-000 … no gaps"]
    bytes["Real type from the bytes,<br/>header read, pixel cap"]
    idcheck["Must be a job id<br/>before any lookup or path"]
    cors["One exact origin"]
  end

  body --> early --> limits
  fields --> order
  files --> bytes
  ids --> idcheck
  origin --> cors

  limits --> disk[("Job folder,<br/>server-chosen names")]
  order --> disk
  bytes --> disk
  disk --> ffmpeg["ffmpeg<br/>argument list, local files only"]
```

## Uploads

- **Refused before reading** when the body isn't `multipart/form-data`, says it's too large, or the queue is full.
- **Limited while streaming:** the number of frames, the size of each and the size of all together. A too-big upload is stopped as it arrives, not after.
- **Judged by their bytes.** A frame's type comes from its first bytes, never its name or MIME type. Only PNG and JPEG pass.
- **Pictures that are too large are refused from their header,** before anything decodes them, so a small file that would unpack into an enormous image can't exhaust memory.
- **Saved under names the server chooses** (`0001.jpg`, …). Nothing a client sends becomes part of a path.
- **A refused upload leaves nothing behind:** its folder is deleted before the refusal is sent.

## Paths

- Job ids are random UUIDs, never counters, so they can't be guessed or walked.
- An id is checked against the exact UUID format before it's used for anything, so `../../etc/passwd` or an encoded version of it is a `404` that touches neither the store nor the disk.
- Every job path is built in one place ([paths.ts](../src/paths.ts)), which refuses anything that isn't a job id.
- At start-up, only folders named like a job id are cleared. Anything else in the jobs folder is left alone.

## ffmpeg

- **Never run through a shell.** Its arguments are a list, so a file name can't become a command.
- **Local files only** (`-protocol_whitelist file`), so a crafted file can't make it fetch a URL.
- **Images read as still images only** (`-f image2`, with file-name patterns off), so a file can't make it switch to some other format, such as a playlist that points elsewhere.
- **No user text in the filter graph.** It holds only numbers the server chose; file paths appear only as inputs and the output.
- **A frame it can't decode stops the render at once** (`-xerror`), instead of being retried.
- **A time limit** stops a render that runs too long, and the next render waits until ffmpeg has really exited.
- **A current ffmpeg from the system,** checked at start-up, not a bundled build that falls behind on fixes.

## Responses

- **Errors are short codes,** never messages, stack traces, file paths or ffmpeg output. The details go to the server log.
- **CORS answers one exact origin.** A wildcard setting stops the server at start-up; any other origin, look-alikes included, gets no permission on each request.
- **On every response:** `Cache-Control: private, no-store` (nothing along the way keeps a copy), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. The `X-Powered-By` header is off.
- **Anything without a route** gets the same JSON `404` as everything else, not a page that echoes the path back.

## Data

- **Nothing is kept.** A job and its files are deleted once downloaded, once expired, or at start-up if left over. There are no accounts and no database.
- **Settings are checked at start-up.** A bad value (a wildcard origin, a relative or root jobs folder) stops the server with a clear message instead of running with a surprise.

## Container

- **Runs as an unprivileged user,** never root.
- **Only what runs ships:** production dependencies and the app's source. No package manager, specs or test helpers.
- **Base image pinned by digest,** so nothing changes underneath it without a deliberate update.
- **Checked locked down:** the smoke check passes with no Linux capabilities, a read-only root filesystem and only `/tmp` writable.

## Dependencies

- Dependency install scripts are blocked; none are allowed.
