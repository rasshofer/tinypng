import { readFile } from 'fs/promises';
import { setTimeout } from 'timers/promises';
import axios, { AxiosInstance, AxiosResponse, isAxiosError } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { AccountError, ClientError, toError } from './errors';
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
  isAxiosError(error) &&
  (error.response === undefined || error.response.status >= 500);

export class TinyPNG {
  private instance: AxiosInstance;
  private retries: number;
  private retryDelay: number;

  constructor(apiKey: string, options: Partial<ClientOptions> = {}) {
    this.retries = options.retries ?? 1;
    this.retryDelay = options.retryDelay ?? 500;
    this.instance = axios.create({
      baseURL: 'https://api.tinify.com',
      timeout: options.timeout ?? 60 * 1000,
      auth: {
        username: 'api',
        password: apiKey,
      },
      ...(options.proxy
        ? { proxy: false, httpsAgent: new HttpsProxyAgent(options.proxy) }
        : {}),
    });
  }

  private async request<T>(send: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await send();
      } catch (error) {
        if (attempt >= this.retries || !isRetryable(error)) {
          throw toError(error);
        }
        await setTimeout(this.retryDelay);
      }
    }
  }

  private async shrink(
    data: string | Uint8Array,
  ): Promise<AxiosResponse<ShrinkResult>> {
    const isUrl = typeof data === 'string' && /^https?:\/\//i.test(data);
    const body = isUrl
      ? {
          source: {
            url: data,
          },
        }
      : await toBuffer(data);

    return this.request(() =>
      this.instance.post<ShrinkResult>('/shrink', body, {
        headers: {
          'Content-Type': isUrl
            ? 'application/json'
            : 'application/octet-stream',
        },
      }),
    );
  }

  /**
   * Checks whether the API key is valid without using up a compression
   */
  async validate(): Promise<ValidateResult> {
    try {
      await this.request(() => this.instance.post('/shrink'));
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
    const {
      data: { input },
      headers: { location },
    } = await this.shrink(data);

    const { data: output, headers } = await this.request(() =>
      config
        ? this.instance.post(location, toOptions(config), {
            responseType: 'arraybuffer',
          })
        : this.instance.get(location, {
            responseType: 'arraybuffer',
          }),
    );

    const buffer = Buffer.from(output);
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
    const {
      data: { input },
      headers: { location },
    } = await this.shrink(data);

    const { headers } = await this.request(() =>
      this.instance.post(location, {
        ...toOptions(config),
        store,
      }),
    );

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
