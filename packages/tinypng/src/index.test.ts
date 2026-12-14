import { readFile } from 'fs/promises';
import axios, { AxiosError, AxiosInstance, AxiosResponse } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountError,
  ClientError,
  ConnectionError,
  ServerError,
  TinyPNG,
  TinyPNGError,
} from '.';

const createMock = vi.spyOn(axios, 'create');
const postMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const getMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();

const OUTPUT_URL = 'https://api.tinify.com/output/2xnsp7jn34e5.jpg';

const OUTPUT_HEADERS = {
  'content-type': 'image/webp',
  'image-width': '530',
  'image-height': '300',
  'compression-count': '42',
};

const mockShrink = () =>
  postMock.mockResolvedValueOnce({
    data: {
      input: {
        size: 207565,
        type: 'image/jpeg',
      },
    },
    headers: {
      location: OUTPUT_URL,
    },
  });

const apiError = (
  status?: number,
  data?: unknown,
  headers: Record<string, string> = {},
) =>
  new AxiosError(
    'Request failed',
    status === undefined ? 'ECONNRESET' : 'ERR_BAD_RESPONSE',
    undefined,
    undefined,
    status === undefined
      ? undefined
      : ({ status, data, headers } as AxiosResponse),
  );

const EXPECTED_RESULT = {
  data: Buffer.from('output'),
  size: 207565,
  type: 'image/jpeg',
  input: {
    size: 207565,
    type: 'image/jpeg',
  },
  output: {
    size: 6,
    type: 'image/webp',
    extension: 'webp',
    width: 530,
    height: 300,
  },
  compressionCount: 42,
};

beforeEach(() => {
  createMock.mockReset();
  postMock.mockReset();
  getMock.mockReset();
  createMock.mockReturnValue({
    post: postMock,
    get: getMock,
  } as unknown as AxiosInstance);
});

describe('TinyPNG', () => {
  describe('Client', () => {
    it('uses a 60 second timeout by default', () => {
      new TinyPNG('abc123');
      expect(createMock).toHaveBeenCalledWith({
        baseURL: 'https://api.tinify.com',
        timeout: 60000,
        auth: {
          username: 'api',
          password: 'abc123',
        },
      });
    });

    it('supports a custom timeout', () => {
      new TinyPNG('abc123', { timeout: 1000 });
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({ timeout: 1000 }),
      );
    });

    it('supports proxies', () => {
      new TinyPNG('abc123', { proxy: 'http://user:pass@localhost:8080' });
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          proxy: false,
          httpsAgent: expect.any(HttpsProxyAgent),
        }),
      );
    });
  });

  describe('Sources', () => {
    beforeEach(() => {
      mockShrink();
      getMock.mockResolvedValueOnce({
        data: Buffer.from('output'),
        headers: OUTPUT_HEADERS,
      });
    });

    it('uploads URLs as JSON', async () => {
      const client = new TinyPNG('abc123');
      const result = await client.compress('http://example.com/example.jpg');

      expect(result).toEqual(EXPECTED_RESULT);
      expect(postMock).toHaveBeenCalledWith(
        '/shrink',
        {
          source: {
            url: 'http://example.com/example.jpg',
          },
        },
        { headers: { 'Content-Type': 'application/json' } },
      );
      expect(getMock).toHaveBeenCalledWith(OUTPUT_URL, {
        responseType: 'arraybuffer',
      });
    });

    it('uploads buffers as binary', async () => {
      const client = new TinyPNG('abc123');
      const result = await client.compress(Buffer.from('image'));

      expect(result).toEqual(EXPECTED_RESULT);
      expect(postMock).toHaveBeenCalledWith('/shrink', Buffer.from('image'), {
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    it('uploads typed arrays as binary', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(new TextEncoder().encode('_image_').subarray(1, 6));

      expect(postMock).toHaveBeenCalledWith('/shrink', Buffer.from('image'), {
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    it('uploads files as binary', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(__filename);

      expect(postMock).toHaveBeenCalledWith(
        '/shrink',
        await readFile(__filename),
        { headers: { 'Content-Type': 'application/octet-stream' } },
      );
    });
  });

  describe('Options', () => {
    beforeEach(() => {
      mockShrink();
      postMock.mockResolvedValueOnce({
        data: Buffer.from('output'),
        headers: OUTPUT_HEADERS,
      });
    });

    it('preserves metadata', async () => {
      const client = new TinyPNG('abc123');
      const result = await client.compress(Buffer.from('image'), {
        preserve: ['copyright'],
      });

      expect(result).toEqual(EXPECTED_RESULT);
      expect(postMock).toHaveBeenNthCalledWith(
        2,
        OUTPUT_URL,
        {
          preserve: ['copyright'],
        },
        { responseType: 'arraybuffer' },
      );
    });

    it('resizes images', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        width: 123,
        height: 456,
        method: 'fit',
        preserve: ['copyright'],
      });

      expect(postMock).toHaveBeenNthCalledWith(
        2,
        OUTPUT_URL,
        {
          resize: {
            method: 'fit',
            width: 123,
            height: 456,
          },
          preserve: ['copyright'],
        },
        { responseType: 'arraybuffer' },
      );
    });

    it('converts images', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        convert: ['image/avif', 'image/webp'],
      });

      expect(postMock).toHaveBeenNthCalledWith(
        2,
        OUTPUT_URL,
        {
          convert: { type: ['image/avif', 'image/webp'] },
        },
        { responseType: 'arraybuffer' },
      );
    });

    it('converts transparent images with a background', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        convert: 'image/jpeg',
        background: '#ff0000',
      });

      expect(postMock).toHaveBeenNthCalledWith(
        2,
        OUTPUT_URL,
        {
          convert: { type: 'image/jpeg' },
          transform: { background: '#ff0000' },
        },
        { responseType: 'arraybuffer' },
      );
    });
  });

  describe('Errors', () => {
    it('throws account errors for invalid keys', async () => {
      postMock.mockRejectedValueOnce(
        apiError(401, {
          error: 'Unauthorized',
          message: 'Credentials are invalid.',
        }),
      );

      const client = new TinyPNG('abc123');
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(AccountError);
      expect(error).toBeInstanceOf(TinyPNGError);
      expect(error).toMatchObject({
        name: 'AccountError',
        message: 'Credentials are invalid.',
        status: 401,
        type: 'Unauthorized',
      });
      expect(postMock).toHaveBeenCalledTimes(1);
    });

    it('parses binary error bodies', async () => {
      mockShrink();
      postMock.mockRejectedValueOnce(
        apiError(
          400,
          Buffer.from(
            JSON.stringify({
              error: 'Flattening required',
              message: 'Image requires flattening',
            }),
          ),
        ),
      );

      const client = new TinyPNG('abc123');
      const error = await client
        .compress(Buffer.from('image'), { convert: 'image/jpeg' })
        .catch((e) => e);

      expect(error).toBeInstanceOf(ClientError);
      expect(error).toMatchObject({
        message: 'Image requires flattening',
        status: 400,
        type: 'Flattening required',
        response: {
          status: 400,
          data: {
            error: 'Flattening required',
            message: 'Image requires flattening',
          },
        },
      });
    });

    it('keeps binary error bodies that are not JSON', async () => {
      mockShrink();
      getMock.mockRejectedValueOnce(apiError(502, Buffer.from('Bad Gateway')));

      const client = new TinyPNG('abc123', { retries: 0 });
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(ServerError);
      expect(error).toMatchObject({
        message: 'Request failed',
        status: 502,
        response: { status: 502, data: Buffer.from('Bad Gateway') },
      });
    });

    it('throws connection errors for network problems', async () => {
      postMock.mockRejectedValue(apiError());

      const client = new TinyPNG('abc123', { retryDelay: 0 });
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe('Error while connecting: Request failed');
      expect(postMock).toHaveBeenCalledTimes(2);
    });

    it('passes through errors not caused by the API', async () => {
      const client = new TinyPNG('abc123');

      await expect(client.compress('./does-not-exist.png')).rejects.toThrow(
        'ENOENT',
      );
      expect(postMock).not.toHaveBeenCalled();
    });
  });

  describe('Retries', () => {
    it('retries server errors once', async () => {
      mockShrink();
      getMock.mockRejectedValueOnce(apiError(503)).mockResolvedValueOnce({
        data: Buffer.from('output'),
        headers: OUTPUT_HEADERS,
      });

      const client = new TinyPNG('abc123', { retryDelay: 0 });

      expect(await client.compress(Buffer.from('image'))).toEqual(
        EXPECTED_RESULT,
      );
      expect(getMock).toHaveBeenCalledTimes(2);
    });

    it('supports a custom number of retries', async () => {
      postMock.mockRejectedValue(apiError(500));

      const client = new TinyPNG('abc123', { retries: 3, retryDelay: 0 });

      await expect(client.compress(Buffer.from('image'))).rejects.toThrow(
        ServerError,
      );
      expect(postMock).toHaveBeenCalledTimes(4);
    });

    it('does not retry client errors', async () => {
      postMock.mockRejectedValue(apiError(415, { message: 'Unsupported' }));

      const client = new TinyPNG('abc123', { retryDelay: 0 });

      await expect(client.compress(Buffer.from('image'))).rejects.toThrow(
        ClientError,
      );
      expect(postMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Validate', () => {
    it('accepts valid keys', async () => {
      postMock.mockRejectedValueOnce(
        apiError(
          400,
          { error: 'Input missing', message: 'Input file is empty.' },
          { 'compression-count': '3' },
        ),
      );

      const client = new TinyPNG('abc123');

      expect(await client.validate()).toEqual({ compressionCount: 3 });
      expect(postMock).toHaveBeenCalledWith('/shrink');
    });

    it('accepts keys that exceeded their monthly limit', async () => {
      postMock.mockRejectedValueOnce(
        apiError(
          429,
          {
            error: 'Too many requests',
            message: 'Your monthly limit has been exceeded.',
          },
          { 'compression-count': '500' },
        ),
      );

      const client = new TinyPNG('abc123');

      expect(await client.validate()).toEqual({ compressionCount: 500 });
    });

    it('rejects invalid keys', async () => {
      postMock.mockRejectedValueOnce(
        apiError(401, {
          error: 'Unauthorized',
          message: 'Credentials are invalid.',
        }),
      );

      const client = new TinyPNG('abc123');

      await expect(client.validate()).rejects.toThrow(AccountError);
    });
  });

  describe('Store', () => {
    it('stores images in cloud storage', async () => {
      mockShrink();
      postMock.mockResolvedValueOnce({
        data: { status: 'success' },
        headers: {
          location: 'https://storage.googleapis.com/bucket/image.webp',
          'compression-count': '7',
        },
      });

      const client = new TinyPNG('abc123');
      const result = await client.store(
        Buffer.from('image'),
        {
          service: 'gcs',
          gcp_access_token: 'token',
          path: 'bucket/image.webp',
        },
        { convert: 'image/webp' },
      );

      expect(result).toEqual({
        location: 'https://storage.googleapis.com/bucket/image.webp',
        input: {
          size: 207565,
          type: 'image/jpeg',
        },
        compressionCount: 7,
      });
      expect(postMock).toHaveBeenNthCalledWith(2, OUTPUT_URL, {
        convert: { type: 'image/webp' },
        store: {
          service: 'gcs',
          gcp_access_token: 'token',
          path: 'bucket/image.webp',
        },
      });
    });
  });
});
