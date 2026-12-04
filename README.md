# Images to Slideshow Converter
## What is this?
API made in node.js that converts a list of images to an mp4, and returns the MP4.

## Stack
Shotlify's browser calls this API directly.

## How to use
Install ffmpeg (4.3 or newer, with libx264), then run `pnpm install && pnpm start` (port 4000)

Or run it in Docker, which brings its own ffmpeg: `docker build --target runtime -t slideshow-api . && docker run --rm -p 4000:4000 slideshow-api`

You'll have to do the piping to connect this to Shotlify if you don't want to use FFmpeg in your terminal.

## Docs
How it works, every route and error, and why it's built this way: [docs/INDEX.md](docs/INDEX.md).

## Legalese

### ffMPEG GPL Stuff
ffMPEG falls under under the public GPL 2.0 license.

Be advised that there are patents not currently collecting royalties, but this is subject to change.

See patents for H.264, AAC and MP3 encoders.

### My Stuff
MIT License

Copyright (c) 2023 Clark Hinchcliff

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
