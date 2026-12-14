# TinyPNG

> A simple and tiny library for shrinking images using TinyPNG’s API

[![Coverage Status](https://coveralls.io/repos/github/rasshofer/tinypng/badge.svg?branch=master)](https://coveralls.io/github/rasshofer/tinypng?branch=master)

## Usage

```sh
npm install --save tinypng
```

```ts
import { TinyPNG } from 'tinypng';
import { readFileSync } from 'fs';

// Head over to https://tinypng.com/developers to get an API key
const client = new TinyPNG('<YOUR API KEY>');
```

```ts
(async () => {
  // Compress file
  const file = await client.compress(readFileSync('./some-file.png'));
  console.log(file);

  // Compress file by path
  const path = await client.compress('./some-file.png');
  console.log(path);

  // Compress URL
  const url = await client.compress('http://example.com/example.jpg');
  console.log(url);
})();
```

AVIF, JPEG XL, WebP, JPEG, and PNG images are supported (HEIC images are compressed to JPEG).

## Result

```ts
{
  data: Buffer, // The compressed image
  input: { size: 207565, type: 'image/jpeg' },
  output: { size: 46480, type: 'image/jpeg', width: 530, height: 300 },
  compressionCount: 42, // Number of compressions this month
  size: 207565, // Same as `input.size` (kept for backwards compatibility)
  type: 'image/jpeg', // Same as `input.type` (kept for backwards compatibility)
}
```

## Timeout

Requests time out after 60 seconds by default. You may provide a custom timeout (in milliseconds) when creating the client.

```ts
const client = new TinyPNG('<YOUR API KEY>', { timeout: 120 * 1000 });
```

## Resizing images

The resizing methods `scale`, `fit`, `cover`, and `thumb` are currently supported. See <https://tinypng.com/developers/reference#request-options> for more details.

```ts
(async () => {
  // Compress file
  const file = await client.compress(readFileSync('./some-file.png'), {
    width: 123,
    height: 456,
    method: 'fit',
  });
  console.log(file);

  // Compress URL
  const url = await client.compress('http://example.com/example.jpg', {
    width: 123,
    height: 456,
    method: 'fit',
  });
  console.log(url);
})();
```

## Preserving metadata

Preserving `copyright` information, the GPS `location`, and the `creation` date are currently supported.

```ts
(async () => {
  // Compress file
  const file = await client.compress(readFileSync('./some-file.png'), {
    preserve: ['copyright'],
  });
  console.log(file);

  // Compress URL
  const url = await client.compress('http://example.com/example.jpg', {
    preserve: ['copyright'],
  });
  console.log(url);
})();
```

## Converting images

Images can be converted to `image/avif`, `image/jxl`, `image/webp`, `image/jpeg`, or `image/png`. When providing multiple types, the smallest result is returned. `*/*` returns the smallest of WebP, JPEG, and PNG. Check `output.type` for the type that was returned.

```ts
(async () => {
  const webp = await client.compress('./some-file.png', {
    convert: 'image/webp',
  });
  console.log(webp.output.type); // image/webp

  const smallest = await client.compress('./some-file.png', {
    convert: ['image/avif', 'image/webp'],
  });
  console.log(smallest.output.type); // image/avif or image/webp
})();
```

Converting transparent images to JPEG requires a `background` color (`white`, `black`, or a hex color like `#ff0000`).

```ts
(async () => {
  const jpeg = await client.compress('./some-file.png', {
    convert: 'image/jpeg',
    background: 'white',
  });
  console.log(jpeg);
})();
```

## Storing images in the cloud

Instead of returning the compressed image, it can be stored in Amazon S3 or Google Cloud Storage directly. All other options (resizing, converting, and preserving metadata) can be passed as third argument. See <https://tinypng.com/developers/reference#saving-to-amazon-s3> for details on the storage options.

```ts
(async () => {
  const { location } = await client.store(
    './some-file.png',
    {
      service: 's3',
      aws_access_key_id: '<ACCESS KEY ID>',
      aws_secret_access_key: '<SECRET ACCESS KEY>',
      region: 'us-west-1',
      path: 'example-bucket/my-images/some-file.png',
    },
    {
      width: 123,
      method: 'scale',
    },
  );
  console.log(location); // https://s3.us-west-1.amazonaws.com/example-bucket/my-images/some-file.png

  await client.store('./some-file.png', {
    service: 'gcs',
    gcp_access_token: '<ACCESS TOKEN>',
    path: 'example-bucket/my-images/some-file.png',
  });
})();
```

## Changelog

- 1.1.0
  - Add support for converting images (`convert` and `background` options)
  - Add support for storing images in Amazon S3 and Google Cloud Storage (`store` method)
  - Add `input`, `output`, and `compressionCount` to the result
  - Add `timeout` option and raise the default timeout from 10 to 60 seconds
  - Fix binary uploads being sent as `multipart/form-data`
  - Fix error responses of resizing, converting, and preserving metadata not being parsed as JSON
  - Fix file paths containing `http://` or `https://` being treated as URLs
  - Fix resizing and metadata preservation options not being sent to the API
  - Fix binary output being corrupted when using resizing or metadata preservation options
  - Update dependencies
- 1.0.0
  - Initial version

## License

Copyright (c) 2022 [Thomas Rasshofer](https://thomasrasshofer.com/)  
Licensed under the MIT license.

See LICENSE for more info.
