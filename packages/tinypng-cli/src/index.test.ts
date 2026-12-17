import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import {
  AccountError,
  ClientError,
  ConnectionError,
  Result,
  ServerError,
  TinyPNG,
} from 'tinypng';
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest';
import { run } from '.';

const ORIGINAL = Buffer.from('original image');
const COMPRESSED = Buffer.from('small');

const md5 = (data: Buffer) => createHash('md5').update(data).digest('hex');

// Patterns always use forward slashes, even on Windows
const posix = (path: string) => path.split(sep).join('/');

const toResult = (data: Buffer): Result => ({
  data,
  size: ORIGINAL.length,
  type: 'image/png',
  input: { size: ORIGINAL.length, type: 'image/png' },
  output: {
    size: data.length,
    type: 'image/png',
    extension: 'png',
    width: 1,
    height: 1,
  },
});

let home: string;
let dir: string;
let env: Record<string, string | undefined>;
let output: string[];
let sleep: Mock<(ms: number) => Promise<unknown>>;
let compress: Mock<TinyPNG['compress']>;
let validate: Mock<TinyPNG['validate']>;
let createClient: Mock<
  (key: string) => { compress: typeof compress; validate: typeof validate }
>;

const cli = (...args: string[]) =>
  run(args, {
    home,
    env,
    log: (message) => output.push(message),
    sleep,
    createClient,
  });

const readCache = async () =>
  JSON.parse(await readFile(join(home, '.tinypng.cache.json'), 'utf8'));

const compressedFiles = () =>
  compress.mock.calls.map(([file]) => file as string).sort();

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tinypng-cli-home-'));
  dir = await mkdtemp(join(tmpdir(), 'tinypng-cli-images-'));
  env = {};
  output = [];
  sleep = vi.fn(async () => undefined);
  compress = vi.fn(async () => toResult(COMPRESSED));
  validate = vi.fn(async () => ({ compressionCount: 0 }));
  createClient = vi.fn(() => ({ compress, validate }));

  await writeFile(join(home, '.tinypng'), 'home-key\n');
  await writeFile(join(dir, 'a.png'), ORIGINAL);
  await writeFile(join(dir, 'b.JPG'), ORIGINAL);
  await writeFile(join(dir, 'notes.txt'), 'not an image');
  await mkdir(join(dir, 'nested'));
  await writeFile(join(dir, 'nested', 'c.jpeg'), ORIGINAL);
  await mkdir(join(dir, '.hidden'));
  await writeFile(join(dir, '.hidden', 'd.png'), ORIGINAL);
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
});

describe('tinypng-cli', () => {
  it('prints the version', async () => {
    expect(await cli('--version')).toBe(0);
    expect(output).toEqual([
      JSON.parse(await readFile(join(__dirname, '..', 'package.json'), 'utf8'))
        .version,
    ]);
  });

  it('prints the help', async () => {
    expect(await cli('-h')).toBe(0);
    expect(output[0]).toMatch(/^Usage/);
  });

  it('rejects unknown options', async () => {
    expect(await cli('--unknown')).toBe(1);
    expect(output.join('\n')).toContain("Unknown option '--unknown'");
  });

  describe('API key', () => {
    it('fails without an API key', async () => {
      await rm(join(home, '.tinypng'));
      expect(await cli(dir)).toBe(1);
      expect(output.join('\n')).toContain('No API key specified');
      expect(createClient).not.toHaveBeenCalled();
    });

    it('reads the API key from the home directory', async () => {
      await cli(dir);
      expect(createClient).toHaveBeenCalledWith('home-key');
    });

    it('prefers the API key from the environment over the home directory', async () => {
      env.TINYPNG_API_KEY = ' env-key ';
      await cli(dir);
      expect(createClient).toHaveBeenCalledWith('env-key');
    });

    it('prefers the API key passed as option', async () => {
      env.TINYPNG_API_KEY = 'env-key';
      await cli(dir, '-k', ' option-key ');
      expect(createClient).toHaveBeenCalledWith('option-key');
    });
  });

  describe('Files', () => {
    it('compresses images within a directory and caches them', async () => {
      expect(await cli(dir)).toBe(0);

      expect(compressedFiles()).toEqual([`${dir}/a.png`, `${dir}/b.JPG`]);
      expect(await readFile(join(dir, 'a.png'))).toEqual(COMPRESSED);
      expect(await readFile(join(dir, 'nested', 'c.jpeg'))).toEqual(ORIGINAL);
      expect(await readCache()).toEqual({
        [`../${basename(dir)}/a.png`]: md5(COMPRESSED),
        [`../${basename(dir)}/b.JPG`]: md5(COMPRESSED),
      });
      expect(output.join('\n')).toContain('Panda just saved you 9 B (64%)');
    });

    it('supports WebP and AVIF images', async () => {
      await writeFile(join(dir, 'e.webp'), ORIGINAL);
      await writeFile(join(dir, 'f.AVIF'), ORIGINAL);
      await cli(dir);

      expect(compressedFiles()).toEqual([
        `${dir}/a.png`,
        `${dir}/b.JPG`,
        `${dir}/e.webp`,
        `${dir}/f.AVIF`,
      ]);
    });

    it('walks directories recursively but skips hidden ones', async () => {
      await cli(dir, '--recursive');

      expect(compressedFiles()).toEqual([
        `${dir}/a.png`,
        `${dir}/b.JPG`,
        `${dir}/nested/c.jpeg`,
      ]);
    });

    it('ignores trailing separators of directories', async () => {
      await cli(`${dir}/`);
      expect(compressedFiles()).toEqual([`${dir}/a.png`, `${dir}/b.JPG`]);
    });

    it('compresses each image only once, however it is addressed', async () => {
      await cli(
        dir,
        `${dir}/`,
        join(dir, 'a.png'),
        relative(process.cwd(), join(dir, 'a.png')),
      );

      expect(compressedFiles()).toEqual([`${dir}/a.png`, `${dir}/b.JPG`]);
    });

    it('compresses single files and ignores non-images', async () => {
      await cli(join(dir, 'nested', 'c.jpeg'), join(dir, 'notes.txt'));

      expect(compress).toHaveBeenCalledTimes(1);
      expect(compress).toHaveBeenCalledWith(
        join(dir, 'nested', 'c.jpeg'),
        undefined,
      );
    });

    it('supports file names with spaces', async () => {
      await writeFile(join(dir, 'with spaces.png'), ORIGINAL);
      await cli(join(dir, 'with spaces.png'));
      expect(compress).toHaveBeenCalledWith(
        join(dir, 'with spaces.png'),
        undefined,
      );
    });

    it('keeps images that could not be compressed any further', async () => {
      compress.mockResolvedValue(toResult(ORIGINAL));

      expect(await cli(join(dir, 'a.png'))).toBe(0);
      expect(output.join('\n')).toContain('any further');
      expect(await readCache()).toEqual({});
    });
  });

  describe('Patterns', () => {
    it('compresses images matching glob patterns', async () => {
      expect(await cli(`${posix(dir)}/**/*.{png,jpeg}`)).toBe(0);

      expect(compressedFiles()).toEqual([
        `${posix(dir)}/a.png`,
        `${posix(dir)}/nested/c.jpeg`,
      ]);
    });

    it('ignores non-images matching glob patterns', async () => {
      expect(await cli(`${posix(dir)}/*.txt`)).toBe(0);

      expect(compress).not.toHaveBeenCalled();
      expect(output.join('\n')).toContain('No previously uncompressed');
    });

    it('prefers existing paths over glob patterns', async () => {
      await mkdir(join(dir, '[draft]'));
      await writeFile(join(dir, '[draft]', 'e.png'), ORIGINAL);

      await cli(join(dir, '[draft]'));

      expect(compressedFiles()).toEqual([`${join(dir, '[draft]')}/e.png`]);
    });
  });

  describe('Output directory', () => {
    let out: string;

    beforeEach(() => {
      out = join(home, 'out');
    });

    it('writes compressed images to the output directory', async () => {
      expect(await cli(dir, '-r', '--out-dir', out)).toBe(0);

      expect(await readFile(join(out, 'a.png'))).toEqual(COMPRESSED);
      expect(await readFile(join(out, 'nested', 'c.jpeg'))).toEqual(COMPRESSED);
      expect(await readFile(join(dir, 'a.png'))).toEqual(ORIGINAL);
      expect(output.join('\n')).toContain(
        `for \`${dir}/a.png\` → \`${join(out, 'a.png')}\``,
      );
    });

    it('keeps paths relative to glob patterns', async () => {
      await cli(`${posix(dir)}/*/*.jpeg`, '-o', out);

      expect(await readFile(join(out, 'nested', 'c.jpeg'))).toEqual(COMPRESSED);
    });

    it('skips images already written to the output directory', async () => {
      await cli(dir, '-o', out);
      compress.mockClear();

      expect(await cli(dir, '-o', out)).toBe(0);
      expect(compress).not.toHaveBeenCalled();

      await rm(join(out, 'a.png'));
      await cli(dir, '-o', out);
      expect(compressedFiles()).toEqual([`${dir}/a.png`]);
    });

    it('still compresses the originals afterwards', async () => {
      await cli(dir, '-o', out);
      compress.mockClear();

      await cli(dir);

      expect(compressedFiles()).toEqual([`${dir}/a.png`, `${dir}/b.JPG`]);
    });

    it('copies images that could not be compressed any further', async () => {
      compress.mockResolvedValue(toResult(ORIGINAL));

      expect(await cli(join(dir, 'a.png'), '-o', out)).toBe(0);
      expect(await readFile(join(out, 'a.png'))).toEqual(ORIGINAL);
      expect(output.join('\n')).toContain('any further, copied it');
    });

    it('ignores images within the output directory', async () => {
      const nestedOut = join(dir, 'compressed');
      await mkdir(nestedOut);
      await writeFile(join(nestedOut, 'a.png'), COMPRESSED);

      await cli(dir, '-r', '-o', nestedOut);

      expect(compressedFiles()).toEqual([
        `${dir}/a.png`,
        `${dir}/b.JPG`,
        `${dir}/nested/c.jpeg`,
      ]);
    });

    it('refuses to write multiple images to the same file', async () => {
      await writeFile(join(dir, 'nested', 'a.png'), ORIGINAL);

      expect(
        await cli(join(dir, 'a.png'), join(dir, 'nested', 'a.png'), '-o', out),
      ).toBe(1);
      expect(output.join('\n')).toContain('would both be written to');
      expect(compress).not.toHaveBeenCalled();
    });

    it('shows the output files on dry runs', async () => {
      await cli(join(dir, 'a.png'), '-o', out, '--dry-run');

      expect(output.join('\n')).toContain(
        `[DRY] Panda will run for \`${join(dir, 'a.png')}\` → \`${join(out, 'a.png')}\``,
      );
      await expect(readFile(join(out, 'a.png'))).rejects.toThrow();
    });
  });

  describe('Cache', () => {
    it('skips cached images unless forced', async () => {
      await cli(dir);
      compress.mockClear();

      expect(await cli(dir)).toBe(0);
      expect(compress).not.toHaveBeenCalled();
      expect(output.join('\n')).toContain('No previously uncompressed');

      await cli(dir, '--force');
      expect(compress).toHaveBeenCalledTimes(2);
    });

    it('recognizes cached images however they are addressed', async () => {
      await cli(join(dir, 'a.png'));
      compress.mockClear();

      await cli(relative(process.cwd(), join(dir, 'a.png')));
      await cli(dir);

      expect(compressedFiles()).toEqual([`${dir}/b.JPG`]);
      expect(Object.keys(await readCache())).toEqual([
        `../${basename(dir)}/a.png`,
        `../${basename(dir)}/b.JPG`,
      ]);
    });

    it('stores keys relative to a custom cache location', async () => {
      const cache = join(dir, 'tinypng.cache.json');
      await cli(dir, '-r', '-c', cache);

      expect(JSON.parse(await readFile(cache, 'utf8'))).toEqual({
        'a.png': md5(COMPRESSED),
        'b.JPG': md5(COMPRESSED),
        'nested/c.jpeg': md5(COMPRESSED),
      });
    });
  });

  describe('Limits', () => {
    it('limits the number of compressions', async () => {
      await cli(dir, '--max', '1');
      expect(compress).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid maximum', async () => {
      expect(await cli(dir, '--max', 'abc')).toBe(1);
      expect(output.join('\n')).toContain('Invalid max specified');
      expect(compress).not.toHaveBeenCalled();
    });

    it.each([
      [[], 5],
      [['--concurrency', '2'], 2],
    ])(
      'limits the number of parallel compressions (%j)',
      async (args, expected) => {
        for (let index = 0; index < 10; index += 1) {
          await writeFile(join(dir, `many-${index}.png`), ORIGINAL);
        }

        let active = 0;
        let peak = 0;
        compress.mockImplementation(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setImmediate(resolve));
          active -= 1;
          return toResult(COMPRESSED);
        });

        expect(await cli(dir, ...args)).toBe(0);
        expect(compress).toHaveBeenCalledTimes(12);
        expect(peak).toBe(expected);
      },
    );

    it('rejects an invalid concurrency', async () => {
      expect(await cli(dir, '--concurrency', '0')).toBe(1);
      expect(output.join('\n')).toContain('Invalid concurrency specified');
    });
  });

  it('does not modify anything on dry runs', async () => {
    await rm(join(home, '.tinypng'));

    expect(await cli(dir, '--dry-run')).toBe(0);
    expect(createClient).not.toHaveBeenCalled();
    expect(await readFile(join(dir, 'a.png'))).toEqual(ORIGINAL);
    await expect(readCache()).rejects.toThrow();
    expect(output.join('\n')).toContain(
      `[DRY] Panda will run for \`${dir}/a.png\``,
    );
  });

  describe('Resizing', () => {
    it('scales images when only one dimension is given', async () => {
      await cli(join(dir, 'a.png'), '--width', '123');
      expect(compress).toHaveBeenCalledWith(join(dir, 'a.png'), {
        method: 'scale',
        width: 123,
        height: undefined,
      });
    });

    it('fits images when both dimensions are given', async () => {
      await cli(join(dir, 'a.png'), '--width', '123', '--height', '456');
      expect(compress).toHaveBeenCalledWith(join(dir, 'a.png'), {
        method: 'fit',
        width: 123,
        height: 456,
      });
    });

    it('supports explicit resize methods', async () => {
      await cli(
        join(dir, 'a.png'),
        '--method',
        'cover',
        '--width',
        '123',
        '--height',
        '456',
      );
      expect(compress).toHaveBeenCalledWith(join(dir, 'a.png'), {
        method: 'cover',
        width: 123,
        height: 456,
      });
    });

    it.each([
      [['--width', 'abc'], 'Invalid width specified'],
      [['--height', '0'], 'Invalid height specified'],
      [['--method', 'crop', '--width', '1'], 'Invalid method specified'],
      [['--method', 'fit'], 'requires both a width and a height'],
      [['--method', 'thumb', '--width', '1'], 'requires both a width'],
      [
        ['--method', 'scale', '--width', '1', '--height', '1'],
        'either a width or a height, but not both',
      ],
    ])('rejects invalid resizing options (%j)', async (args, message) => {
      expect(await cli(join(dir, 'a.png'), ...args)).toBe(1);
      expect(output.join('\n')).toContain(message);
      expect(compress).not.toHaveBeenCalled();
    });
  });

  describe('Errors', () => {
    it('validates the API key before compressing', async () => {
      validate.mockRejectedValue(
        new AccountError('Credentials are invalid.', { status: 401 }),
      );

      expect(await cli(dir)).toBe(1);
      expect(output.join('\n')).toContain(
        'Invalid API key: Credentials are invalid.',
      );
      expect(compress).not.toHaveBeenCalled();
    });

    it('ignores other problems when validating the API key', async () => {
      validate.mockRejectedValue(new ConnectionError('Error while connecting'));

      expect(await cli(join(dir, 'a.png'))).toBe(0);
      expect(compress).toHaveBeenCalledTimes(1);
    });

    it('reports API errors', async () => {
      compress.mockRejectedValue(
        new ClientError('Image requires flattening.', { status: 400 }),
      );

      expect(await cli(join(dir, 'a.png'))).toBe(1);
      expect(output.join('\n')).toContain(
        `Compression failed for \`${join(dir, 'a.png')}\`: Image requires flattening.`,
      );
      expect(compress).toHaveBeenCalledTimes(1);
      expect(await readFile(join(dir, 'a.png'))).toEqual(ORIGINAL);
    });

    it('reports other errors', async () => {
      compress.mockRejectedValue(new Error('EACCES: permission denied'));

      expect(await cli(join(dir, 'a.png'))).toBe(1);
      expect(output.join('\n')).toContain(': EACCES: permission denied');
      expect(compress).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['network errors', new ConnectionError('Error while connecting')],
      ['server errors', new ServerError('Unavailable', { status: 503 })],
      ['rate limiting', new AccountError('Slow down.', { status: 429 })],
    ])('retries %s with back-off', async (_, error) => {
      compress
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(toResult(COMPRESSED));

      expect(await cli(join(dir, 'a.png'))).toBe(0);
      expect(compress).toHaveBeenCalledTimes(3);
      expect(sleep.mock.calls).toEqual([[1000], [2000]]);
      expect(output.join('\n')).toContain('(attempt 2 of 4)');
      expect(await readFile(join(dir, 'a.png'))).toEqual(COMPRESSED);
    });

    it('gives up after three retries', async () => {
      compress.mockRejectedValue(
        new ServerError('Internal error', { status: 500 }),
      );

      expect(await cli(join(dir, 'a.png'))).toBe(1);
      expect(compress).toHaveBeenCalledTimes(4);
      expect(sleep.mock.calls).toEqual([[1000], [2000], [4000]]);
    });

    it('does not retry when the monthly limit has been exceeded', async () => {
      compress.mockRejectedValue(
        new AccountError('Your monthly limit has been exceeded', {
          status: 429,
        }),
      );

      expect(await cli(join(dir, 'a.png'))).toBe(1);
      expect(compress).toHaveBeenCalledTimes(1);
      expect(output.join('\n')).toContain(
        ': Your monthly limit has been exceeded',
      );
    });
  });
});
