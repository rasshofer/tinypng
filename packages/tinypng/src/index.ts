import { readFile } from 'fs/promises';
import { setTimeout } from 'timers/promises';
import {
  AccountError,
  ClientError,
  ConnectionError,
  ServerError,
} from './errors';
import { createAgent, request, RequestOptions, Response } from './request';
import {
  ClientOptions,
  Config,
  Result,
  ShrinkResult,
  StoreConfig,
  StoreResult,
  ValidateResult,
} from './types';

const toBuffer = async (data: string | Uint8Array): Promise<Buffer> => {
  if (typeof data === 'string') {
    return readFile(data);
  }

  return Buffer.isBuffer(data)
    ? data
    : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
};

const toNumber = (value: unknown): number | undefined =>
  value === undefined || value === null || value === ''
    ? undefined
    : Number(value);

const toOptions = (config: Config) => ({
  resize: config.method
    ? {
        method: config.method,
        width: config.width,
        height: config.height,
      }
    : undefined,
  preserve: config.preserve,
  convert: config.convert ? { type: config.convert } : undefined,
  transform: config.background ? { background: config.background } : undefined,
});

// Network problems and server errors are usually temporary
const isRetryable = (error: unknown): boolean =>
  error instanceof ConnectionError || error instanceof ServerError;

export class TinyPNG {
  private options: RequestOptions;
  private retries: number;
  private retryDelay: number;

  constructor(apiKey: string, options: Partial<ClientOptions> = {}) {
    this.retries = options.retries ?? 1;
    this.retryDelay = options.retryDelay ?? 500;
    this.options = {
      auth: apiKey,
      timeout: options.timeout ?? 60 * 1000,
      agent: createAgent(options.proxy),
    };
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: Buffer | object,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await request(method, path, body, this.options);
      } catch (error) {
        if (attempt >= this.retries || !isRetryable(error)) {
          throw error;
        }
        await setTimeout(this.retryDelay);
      }
    }
  }

  private async shrink(
    data: string | Uint8Array,
  ): Promise<{ input: ShrinkResult['input']; location: string }> {
    const isUrl = typeof data === 'string' && /^https?:\/\//i.test(data);
    const { headers, body } = await this.request(
      'POST',
      '/shrink',
      isUrl
        ? {
            source: {
              url: data,
            },
          }
        : await toBuffer(data),
    );

    return {
      input: (JSON.parse(body.toString('utf8')) as ShrinkResult).input,
      location: String(headers.location),
    };
  }

  /**
   * Checks whether the API key is valid without using up a compression
   */
  async validate(): Promise<ValidateResult> {
    try {
      await this.request('POST', '/shrink');
    } catch (error) {
      // Valid keys receive an error about the missing image, and keys that
      // exceeded their monthly limit are still valid
      if (
        error instanceof ClientError ||
        (error instanceof AccountError && error.status === 429)
      ) {
        return {
          compressionCount: toNumber(
            error.response?.headers['compression-count'],
          ),
        };
      }
      throw error;
    }

    return {};
  }

  async compress(data: string | Uint8Array, config?: Config): Promise<Result> {
    const { input, location } = await this.shrink(data);

    const { body: buffer, headers } = config
      ? await this.request('POST', location, toOptions(config))
      : await this.request('GET', location);
    const type = String(headers['content-type'] ?? input.type);

    return {
      data: buffer,
      size: input.size,
      type: input.type,
      input,
      output: {
        size: buffer.length,
        type,
        extension: type.split('/')[1],
        width: Number(headers['image-width']),
        height: Number(headers['image-height']),
      },
      compressionCount: toNumber(headers['compression-count']),
    };
  }

  async store(
    data: string | Uint8Array,
    store: StoreConfig,
    config: Config = {},
  ): Promise<StoreResult> {
    const { input, location } = await this.shrink(data);

    const { headers } = await this.request('POST', location, {
      ...toOptions(config),
      store,
    });

    return {
      location: String(headers.location),
      input,
      compressionCount: toNumber(headers['compression-count']),
    };
  }
}

export {
  AccountError,
  ClientError,
  ConnectionError,
  ServerError,
  TinyPNGError,
} from './errors';
export type { ErrorResponse } from './errors';
export * from './types';
