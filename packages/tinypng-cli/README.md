# TinyPNG CLI

> Handy command line tool for shrinking images using the TinyPNG API

## Installation

```sh
npm install -g tinypng-cli
```

Requires Node.js 22.17 or newer.

## Preamble

To use TinyPNG CLI, you need an API key for TinyPNG. You can get one at <https://tinypng.com/developers>.

## Usage

TinyPNG CLI allows you to provide your API key in three different ways. The more convenient one is to save the API key into a file called `.tinypng` within your home directory. You may also provide it via the `TINYPNG_API_KEY` environment variable (handy for build scripts and CI), or as an option while running the CLI. The option takes precedence over the environment variable, which takes precedence over the file.

```sh
tinypng demo.png -k '<YOUR API KEY>'
TINYPNG_API_KEY='<YOUR API KEY>' tinypng demo.png
```

AVIF, WebP, JPEG, and PNG images are supported.

To shrink all images within the current directory:

```sh
tinypng .
```

To shrink all images within the current directory and its subdirectories, use the `-r` flag. Hidden files and directories are skipped.

```sh
tinypng . -r
```

To shrink all images within a specific directory (`assets/img` in this example):

```sh
tinypng assets/img
```

Need to limit the number of compressions at a time? Use the `-m, --max` flag:

```sh
tinypng assets/img --max 100
```

You may also provide multiple directories or single images:

```sh
tinypng assets/img1 assets/img2
tinypng assets/img/demo1.png assets/img/demo2.png
```

Glob patterns are supported as well, which is handy on Windows (where wildcards aren't expanded by the shell) and for patterns like `**` in shells without `globstar`. Quote the pattern to keep your shell from expanding it. Hidden files and directories are skipped.

```sh
tinypng 'assets/**/*-1200.{png,jpg}' --width 1200
```

To keep the original images, use the `-o, --out-dir` flag. Compressed images are written to the given directory instead, keeping their paths relative to the given directory or pattern (`assets/compressed/icons/demo.png` for `assets/img/icons/demo.png` in this example). Images that can't be compressed any further are copied as they are, so the output directory always contains all images.

```sh
tinypng assets/img -r --out-dir assets/compressed
```

To resize an image, use the `--width` and/or `--height` flag. Providing only one of them scales the image proportionally, providing both fits the image within the given dimensions.

```sh
tinypng assets/img/demo.png --width 123
tinypng assets/img/demo.png --height 123
tinypng assets/img/demo.png --width 123 --height 123
```

To use a different resize method, use the `--method` flag. `scale` requires either a width or a height, `fit`, `cover`, and `thumb` require both. See <https://tinypng.com/developers/reference#resizing-images> for details.

```sh
tinypng assets/img/demo.png --method cover --width 123 --height 123
```

By default, this tool caches a map of all compressed images sent to the API in `~/.tinypng.cache.json`. To change this location, use the `-c, --cache` flag:

```sh
tinypng . -r --cache /path/to/myCache.json
```

When using `--out-dir`, the cache map tracks the output files instead, so images are compressed again if their output file has been removed. Images are stored in the cache map relative to its location, so you may also commit a cache map within your project (e.g. `--cache tinypng.cache.json`) and share it with others.

Images are compressed 5 at a time. To change this, use the `--concurrency` flag. Requests failing due to network errors, server errors, or rate limiting are retried up to 3 times with an increasing delay.

```sh
tinypng . -r --concurrency 2
```

If you want to forcibly recompress assets, use the `--force` flag. For a dry run output of all files that will be sent to the API, use the `--dry-run` flag.

The CLI exits with a non-zero exit code if no API key is available, an option is invalid, or any image fails to compress.

For converting images or storing them in the cloud, use the [`tinypng`](https://www.npmjs.com/package/tinypng) package.

## Changelog

- 1.1.0
  - Add support for glob patterns (e.g. `tinypng 'assets/**/*.png'`)
  - Add `-o, --out-dir` option for keeping the original images
  - Require Node.js 22.17 or newer
- 1.0.0
  - Rewrite in TypeScript on top of the [`tinypng`](https://www.npmjs.com/package/tinypng) package
  - Require Node.js 22 or newer and drop all third-party dependencies in favor of Node.js built-ins
  - Add support for AVIF and WebP images
  - Add support for reading the API key from the `TINYPNG_API_KEY` environment variable
  - Add `--method` option for choosing the resize method (`scale`, `fit`, `cover`, or `thumb`)
  - Add `--concurrency` option and compress 5 images at a time instead of all at once
  - Retry requests failing due to network errors, server errors, or rate limiting
  - Show the actual error message when compression fails
  - Validate the API key before compressing any images
  - Fix resizing by sending the appropriate resize method (`scale` for one dimension, `fit` for both)
  - Fix file names with spaces not being found
  - Fix images being compressed twice when addressed in different ways (e.g. `./a.png` and `a.png`)
  - Store images in the cache map relative to its location (images cached by previous versions will be compressed once more)
  - Reject unknown options and invalid option values instead of silently ignoring them
  - Exit with a non-zero exit code on errors
  - Skip hidden files and directories
- 0.0.8
  - Implement cache map support and support for forcing compression
  - Implement dry-run support
  - Implement maximum runs support to enable batching
- 0.0.7
  - Implement support for uppercase file extensions
- 0.0.6
  - Prevent any file changes in case JSON parsing fails or any other HTTP error occurred
- 0.0.5
  - Add support for image resize functionality
- 0.0.4
  - Make recursive directory walking optional
- 0.0.3
  - Updated API endpoint
  - Check for valid JSON response
- 0.0.2
  - JP(E)G support
- 0.0.1
  - Initial version

## License

Copyright (c) 2017 [websperts](https://websperts.com/)  
Licensed under the MIT license.

See LICENSE for more info.

## Contributors

- [@rasshofer](https://github.com/rasshofer)
- [@maxkueng](https://github.com/maxkueng)
- [@tholu](https://github.com/tholu)
- [@mvenghaus](https://github.com/mvenghaus)
- [@jblok](https://github.com/jblok)
- [@tomatolicious](https://github.com/tomatolicious)
- [@kolya182](https://github.com/kolya182)
- [@baublet](https://github.com/baublet)
