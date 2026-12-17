import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  copyFile,
  glob,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseArgs, styleText } from 'node:util';
import {
  AccountError,
  Config,
  ConnectionError,
  ResizeConfig,
  ServerError,
  TinyPNG,
} from 'tinypng';

export type Environment = {
  home: string;
  env: Record<string, string | undefined>;
  log: (message: string) => void;
  sleep: (ms: number) => Promise<unknown>;
  createClient: (key: string) => Pick<TinyPNG, 'compress' | 'validate'>;
};

type CacheMap = Record<string, string>;

type Image = {
  file: string;
  /** Path relative to the given directory or pattern, used for --out-dir */
  relative: string;
};

type Method = ResizeConfig['method'];

const IMAGE_PATTERN = /\.(png|jpe?g|webp|avif)$/i;

const GLOB_PATTERN = /[*?[\]{}]/;

const METHODS: Method[] = ['scale', 'fit', 'cover', 'thumb'];

const DEFAULT_CONCURRENCY = 5;

const RETRIES = 3;

const HELP = `Usage
  tinypng <path|pattern> ...

Example
  tinypng .
  tinypng assets/img
  tinypng assets/img/test.png
  tinypng assets/img/test.jpg
  tinypng assets/img/test.webp
  tinypng 'assets/**/*-1200.*' --width 1200
  tinypng assets/img --out-dir assets/compressed

Options
  -k, --key        Provide an API key. Defaults to $TINYPNG_API_KEY or ~/.tinypng
  -r, --recursive  Walk given directory recursively
  -o, --out-dir    Write compressed images to a directory instead of
                   overwriting the originals
  --width          Resize an image to a specified width
  --height         Resize an image to a specified height
  --method         Resize method (scale, fit, cover or thumb). Defaults to
                   scale for one dimension and fit for both
  --force          Ignore caching to prevent repeat API requests
  --dry-run        Dry run -- no files actually modified
  -c, --cache      Cache map location. Defaults to ~/.tinypng.cache.json
  -v, --version    Show installed version
  -m, --max        Maximum to run at a time. Defaults to -1 (no max)
  --concurrency    Number of images to compress in parallel. Defaults to ${DEFAULT_CONCURRENCY}
  -h, --help       Show help`;

class UsageError extends Error {}

const getVersion = (): string =>
  JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'))
    .version;

const md5 = async (file: string): Promise<string> =>
  createHash('md5')
    .update(await readFile(file))
    .digest('hex');

const formatSize = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(2)} ${units[unit]}`;
};

const readCacheMap = async (location: string): Promise<CacheMap> => {
  try {
    const cacheMap = JSON.parse(await readFile(location, 'utf8'));
    return cacheMap && typeof cacheMap === 'object' ? cacheMap : {};
  } catch {
    return {};
  }
};

const readKey = async (location: string): Promise<string> => {
  try {
    return (await readFile(location, 'utf8')).trim();
  } catch {
    return '';
  }
};

const trimTrailingSeparators = (path: string): string => {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed === '' || trimmed.endsWith(':') ? path : trimmed;
};

const toSegments = (path: string): string[] =>
  path.split(sep).filter((segment) => segment !== '' && segment !== '.');

const isHidden = (path: string): boolean =>
  toSegments(path).some((segment) => segment.startsWith('.'));

// The base of a pattern is everything before the first segment containing
// wildcards, e.g. `assets` for `assets/*/*.png`
const getPatternBase = (pattern: string): string => {
  const segments = pattern.split(/[\\/]/);
  const index = segments.findIndex((segment) => GLOB_PATTERN.test(segment));
  return (
    segments.slice(0, index).join('/') || (isAbsolute(pattern) ? '/' : '.')
  );
};

const findImages = async (
  paths: string[],
  recursive: boolean,
): Promise<Image[]> => {
  const images: Image[] = [];

  for (const path of paths) {
    const stats = await stat(path).catch(() => undefined);

    if (stats?.isDirectory()) {
      const directory = trimTrailingSeparators(path);
      const entries = await readdir(directory, {
        recursive,
        withFileTypes: true,
      });

      for (const entry of entries) {
        const segments = relative(
          directory,
          join(entry.parentPath, entry.name),
        ).split(sep);
        if (
          entry.isFile() &&
          IMAGE_PATTERN.test(entry.name) &&
          !segments.some((segment) => segment.startsWith('.'))
        ) {
          images.push({
            file: `${directory.replace(/[\\/]$/, '')}/${segments.join('/')}`,
            relative: segments.join('/'),
          });
        }
      }
    } else if (stats?.isFile()) {
      if (IMAGE_PATTERN.test(basename(path))) {
        images.push({ file: path, relative: basename(path) });
      }
    } else if (GLOB_PATTERN.test(path)) {
      const base = getPatternBase(path);

      for await (const match of glob(path)) {
        const relativePath = relative(base, match);
        if (
          IMAGE_PATTERN.test(match) &&
          !isHidden(relativePath) &&
          (await stat(match)).isFile()
        ) {
          images.push({
            file: match.split(sep).join('/'),
            relative: relativePath.split(sep).join('/'),
          });
        }
      }
    }
  }

  const unique = new Map<string, Image>();

  for (const image of images) {
    if (!unique.has(resolve(image.file))) {
      unique.set(resolve(image.file), image);
    }
  }

  return [...unique.values()];
};

// Cache keys are relative to the cache map so the same file always maps to the
// same key, regardless of the working directory or how it has been addressed
const getCacheKey = (cacheMapLocation: string, file: string): string =>
  relative(dirname(resolve(cacheMapLocation)), resolve(file))
    .split(sep)
    .join('/');

const mapWithConcurrency = async <T, R>(
  items: T[],
  concurrency: number,
  callback: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await callback(items[index]);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );

  return results;
};

// The API responds with 429 both when the monthly limit has been exceeded
// (which retrying cannot fix) and when requests are being rate limited
const isRetryable = (error: unknown): boolean =>
  error instanceof ConnectionError ||
  error instanceof ServerError ||
  (error instanceof AccountError &&
    error.status === 429 &&
    !/monthly/i.test(error.message));

const describeError = (error: unknown): string =>
  error instanceof Error && error.message ? `: ${error.message}` : '';

const parseInteger = (
  name: string,
  value: string | undefined,
  min: number,
): number | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const number = Number(value);

  if (!Number.isInteger(number) || number < min) {
    throw new UsageError(
      `Invalid ${name} specified. Please specify an integer of at least ${min}.`,
    );
  }

  return number;
};

const parseResize = (
  method: string | undefined,
  width: number | undefined,
  height: number | undefined,
): Config | undefined => {
  if (method === undefined && width === undefined && height === undefined) {
    return undefined;
  }

  const resolved = method ?? (width && height ? 'fit' : 'scale');

  if (!METHODS.includes(resolved as Method)) {
    throw new UsageError(
      `Invalid method specified. Please specify one of ${METHODS.join(', ')}.`,
    );
  }

  if (
    resolved === 'scale' &&
    (width === undefined) === (height === undefined)
  ) {
    throw new UsageError(
      'The scale method requires either a width or a height, but not both.',
    );
  }

  if (resolved !== 'scale' && (width === undefined || height === undefined)) {
    throw new UsageError(
      `The ${resolved} method requires both a width and a height.`,
    );
  }

  return {
    method: resolved as Method,
    width,
    height,
  };
};

export const run = async (
  args: string[],
  environment: Partial<Environment> = {},
): Promise<number> => {
  const {
    home = homedir(),
    env = process.env,
    log = console.log,
    sleep = setTimeout,
    createClient = (key: string) =>
      // Retries are handled below with a longer back-off
      new TinyPNG(key, { retries: 0 }),
  } = environment;

  let values;
  let positionals;
  let max: number;
  let concurrency: number;
  let resize: Config | undefined;

  try {
    ({ values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        key: { type: 'string', short: 'k' },
        recursive: { type: 'boolean', short: 'r' },
        'out-dir': { type: 'string', short: 'o' },
        width: { type: 'string' },
        height: { type: 'string' },
        method: { type: 'string' },
        force: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        cache: { type: 'string', short: 'c' },
        version: { type: 'boolean', short: 'v' },
        max: { type: 'string', short: 'm' },
        concurrency: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }));

    max = parseInteger('max', values.max, -1) ?? -1;
    concurrency =
      parseInteger('concurrency', values.concurrency, 1) ?? DEFAULT_CONCURRENCY;
    resize = parseResize(
      values.method,
      parseInteger('width', values.width, 1),
      parseInteger('height', values.height, 1),
    );
  } catch (error) {
    log(styleText(['bold', 'red'], (error as Error).message));
    log('Run `tinypng --help` for usage information.');
    return 1;
  }

  const version = getVersion();

  if (values.version) {
    log(version);
    return 0;
  }

  if (values.help) {
    log(HELP);
    return 0;
  }

  log(styleText(['underline', 'bold'], 'TinyPNG CLI'));
  log(`v${version}\n`);

  const dryRun = values['dry-run'] ?? false;
  const key = dryRun
    ? ''
    : (values.key?.trim() ??
      (env.TINYPNG_API_KEY?.trim() || (await readKey(join(home, '.tinypng')))));

  if (!dryRun && key.length === 0) {
    log(
      styleText(
        ['bold', 'red'],
        `No API key specified. You can get one at ${styleText('underline', 'https://tinypng.com/developers')}.`,
      ),
    );
    return 1;
  }

  const cacheMapLocation =
    values.cache?.trim() || join(home, '.tinypng.cache.json');
  const cacheMap = await readCacheMap(cacheMapLocation);

  const outDir = values['out-dir']?.trim() || undefined;

  // Images previously written to the output directory are not compressed again
  const images = (
    await findImages(
      positionals.length ? positionals : ['.'],
      values.recursive ?? false,
    )
  ).filter(
    ({ file }) =>
      outDir === undefined ||
      !resolve(file).startsWith(`${resolve(outDir)}${sep}`),
  );

  const getTarget = ({ file, relative }: Image): string =>
    outDir === undefined ? file : join(outDir, relative);

  const targets = new Map<string, string>();

  for (const image of images) {
    const target = resolve(getTarget(image));
    const existing = targets.get(target);

    if (existing !== undefined) {
      log(
        styleText(
          ['bold', 'red'],
          `✘ \`${existing}\` and \`${image.file}\` would both be written to \`${getTarget(image)}\``,
        ),
      );
      return 1;
    }

    targets.set(target, image.file);
  }

  // The cache map stores the checksum each input file will have on the next
  // run for each output file, which is the compressed image when overwriting
  // originals and the original image when writing to another directory
  const isCached = async (image: Image): Promise<boolean> => {
    const target = getTarget(image);
    return (
      cacheMap[getCacheKey(cacheMapLocation, target)] ===
        (await md5(image.file)) &&
      (outDir === undefined ||
        (await stat(target).then(
          () => true,
          () => false,
        )))
    );
  };

  const candidates = values.force
    ? images
    : (
        await Promise.all(
          images.map(async (image) =>
            (await isCached(image)) ? undefined : image,
          ),
        )
      ).filter((image): image is Image => image !== undefined);

  if (candidates.length === 0) {
    log(
      `${styleText(['bold', 'red'], '✘ No previously uncompressed images found.\n')}${styleText('yellow', '  Use the `--force` flag to force recompression...')}`,
    );
    return 0;
  }

  log(
    `${styleText(['bold', 'green'], `✔ Found ${candidates.length} image${candidates.length === 1 ? '' : 's'}`)}\n`,
  );
  log(styleText('bold', 'Processing...'));

  const selected = max >= 0 ? candidates.slice(0, max) : candidates;

  const describeTarget = (image: Image): string =>
    outDir === undefined ? '' : ` → \`${getTarget(image)}\``;

  if (dryRun) {
    selected.forEach((image) => {
      log(
        styleText(
          'yellow',
          `[DRY] Panda will run for \`${image.file}\`${describeTarget(image)}`,
        ),
      );
    });
    return 0;
  }

  const client = createClient(key);

  try {
    await client.validate();
  } catch (error) {
    // Other problems are reported (and retried) for each image below
    if (error instanceof AccountError) {
      log(
        styleText(['bold', 'red'], `✘ Invalid API key${describeError(error)}`),
      );
      return 1;
    }
  }

  const compress = async (file: string) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await client.compress(file, resize);
      } catch (error) {
        if (attempt >= RETRIES || !isRetryable(error)) {
          throw error;
        }
        log(
          styleText(
            'yellow',
            `↻ Retrying \`${file}\`${describeError(error)} (attempt ${attempt + 2} of ${RETRIES + 1})`,
          ),
        );
        await sleep(1000 * 2 ** attempt);
      }
    }
  };

  const results = await mapWithConcurrency(
    selected,
    concurrency,
    async (image) => {
      const { file } = image;
      const target = getTarget(image);

      try {
        const result = await compress(file);

        if (outDir !== undefined) {
          await mkdir(dirname(target), { recursive: true });
        }

        if (result.data.length >= result.size) {
          // The output directory should contain all images
          if (outDir !== undefined) {
            await copyFile(file, target);
            cacheMap[getCacheKey(cacheMapLocation, target)] = await md5(file);
          }
          log(
            styleText(
              'yellow',
              `✘ Couldn’t compress \`${file}\` any further${outDir === undefined ? '' : `, copied it${describeTarget(image)}`}`,
            ),
          );
          return true;
        }

        const saved = result.size - result.data.length;
        const percentage = Math.round((saved / result.size) * 100);

        await writeFile(target, result.data);
        cacheMap[getCacheKey(cacheMapLocation, target)] = await md5(file);

        log(
          styleText(
            'green',
            `✔ Panda just saved you ${styleText('bold', `${formatSize(saved)} (${percentage}%)`)} for \`${file}\`${describeTarget(image)}`,
          ),
        );
        return true;
      } catch (error) {
        log(
          styleText(
            'red',
            `✘ Compression failed for \`${file}\`${describeError(error)}`,
          ),
        );
        return false;
      }
    },
  );

  await writeFile(cacheMapLocation, JSON.stringify(cacheMap, null, '\t'));

  return results.every(Boolean) ? 0 : 1;
};
