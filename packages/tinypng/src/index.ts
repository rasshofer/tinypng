import { readFile } from 'fs/promises';
import axios, { AxiosInstance, AxiosResponse } from 'axios';
import {
  ClientOptions,
  Config,
  Result,
  ShrinkResult,
  StoreConfig,
  StoreResult,
} from './types';

const toBuffer = async (data: string | Buffer): Promise<Buffer> =>
  typeof data === 'string' ? readFile(data) : data;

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

// Binary requests receive error bodies as buffers, so they are parsed into
// the same JSON structure all other requests receive
const parseErrorBody = (error: unknown): never => {
  const response = (error as { response?: { data?: unknown } })?.response;

  if (
    response &&
    (Buffer.isBuffer(response.data) || response.data instanceof ArrayBuffer)
  ) {
    try {
      response.data = JSON.parse(
        Buffer.from(response.data as Buffer).toString('utf8'),
      );
    } catch {
      // Keep the original body if it is not JSON
    }
  }

  throw error;
};

export class TinyPNG {
  private instance: AxiosInstance;

  constructor(apiKey: string, options: Partial<ClientOptions> = {}) {
    this.instance = axios.create({
      baseURL: 'https://api.tinify.com',
      timeout: options.timeout ?? 60 * 1000,
      auth: {
        username: 'api',
        password: apiKey,
      },
    });
  }

  private async shrink(
    data: string | Buffer,
  ): Promise<AxiosResponse<ShrinkResult>> {
    const isUrl = typeof data === 'string' && /^https?:\/\//i.test(data);
    return this.instance.post<ShrinkResult>(
      '/shrink',
      isUrl
        ? {
            source: {
              url: data,
            },
          }
        : await toBuffer(data),
      {
        headers: {
          'Content-Type': isUrl
            ? 'application/json'
            : 'application/octet-stream',
        },
      },
    );
  }

  async compress(data: string | Buffer, config?: Config): Promise<Result> {
    const {
      data: { input },
      headers: { location },
    } = await this.shrink(data);

    const { data: output, headers } = config
      ? await this.instance
          .post(location, toOptions(config), {
            responseType: 'arraybuffer',
          })
          .catch(parseErrorBody)
      : await this.instance
          .get(location, {
            responseType: 'arraybuffer',
          })
          .catch(parseErrorBody);

    const buffer = Buffer.from(output);

    return {
      data: buffer,
      size: input.size,
      type: input.type,
      input,
      output: {
        size: buffer.length,
        type: String(headers['content-type'] ?? input.type),
        width: Number(headers['image-width']),
        height: Number(headers['image-height']),
      },
      compressionCount: toNumber(headers['compression-count']),
    };
  }

  async store(
    data: string | Buffer,
    store: StoreConfig,
    config: Config = {},
  ): Promise<StoreResult> {
    const {
      data: { input },
      headers: { location },
    } = await this.shrink(data);

    const { headers } = await this.instance.post(location, {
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

export * from './types';
