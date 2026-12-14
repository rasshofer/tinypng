import { readFile } from 'fs/promises';
import { createServer, IncomingHttpHeaders, Server } from 'http';
import { AddressInfo } from 'net';
import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountError,
  ClientError,
  ConnectionError,
  ServerError,
  TinyPNG,
  TinyPNGError,
} from '.';

const OUTPUT_PATH = '/output/2xnsp7jn34e5.jpg';
const OUTPUT_URL = `https://api.tinify.com${OUTPUT_PATH}`;

const OUTPUT_HEADERS = {
  'content-type': 'image/webp',
  'image-width': '530',
  'image-height': '300',
  'compression-count': '42',
};

const INPUT = {
  size: 207565,
  type: 'image/jpeg',
};

const EXPECTED_RESULT = {
  data: Buffer.from('output'),
  size: 207565,
  type: 'image/jpeg',
  input: INPUT,
  output: {
    size: 6,
    type: 'image/webp',
    extension: 'webp',
    width: 530,
    height: 300,
  },
  compressionCount: 42,
};

type Request = { headers: Record<string, string>; body: unknown };

const api = () => nock('https://api.tinify.com');

const parse = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
};

// Records the requests intercepted by a scope
const record = (scope: nock.Scope, requests: Request[] = []) =>
  scope.on('request', (req, _, body: string) => {
    requests.push({
      headers: Object.fromEntries(
        new Headers(
          req.headers as unknown as ConstructorParameters<typeof Headers>[0],
        ),
      ),
      body: parse(body),
    });
  });

const mockShrink = (requests?: Request[]) =>
  record(
    api()
      .post('/shrink')
      .reply(201, { input: INPUT }, { location: OUTPUT_URL }),
    requests,
  );

const mockOutput = (method: 'get' | 'post', requests?: Request[]) =>
  record(
    api()
      [method](OUTPUT_PATH)
      .reply(200, Buffer.from('output'), OUTPUT_HEADERS),
    requests,
  );

beforeEach(() => {
  nock.disableNetConnect();
  nock.enableNetConnect('127.0.0.1');
});

afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
  vi.unstubAllEnvs();
});

describe('TinyPNG', () => {
  describe('Client', () => {
    it('authenticates with the API key', async () => {
      const requests: Request[] = [];
      mockShrink(requests);
      mockOutput('get');

      await new TinyPNG('abc123').compress(Buffer.from('image'));

      expect(requests[0].headers.authorization).toBe(
        `Basic ${Buffer.from('api:abc123').toString('base64')}`,
      );
    });

    it('supports a custom timeout', async () => {
      api().post('/shrink').delay(200).reply(201, { input: INPUT });

      const client = new TinyPNG('abc123', { timeout: 20, retries: 0 });
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe(
        'Error while connecting: timeout of 20ms exceeded',
      );
    });
  });

  describe('Sources', () => {
    it('uploads URLs as JSON', async () => {
      const requests: Request[] = [];
      mockShrink(requests);
      mockOutput('get');

      const client = new TinyPNG('abc123');
      const result = await client.compress('http://example.com/example.jpg');

      expect(result).toEqual(EXPECTED_RESULT);
      expect(requests[0].headers['content-type']).toBe('application/json');
      expect(requests[0].body).toEqual({
        source: {
          url: 'http://example.com/example.jpg',
        },
      });
    });

    it('uploads buffers as binary', async () => {
      const requests: Request[] = [];
      mockShrink(requests);
      mockOutput('get');

      const client = new TinyPNG('abc123');
      const result = await client.compress(Buffer.from('image'));

      expect(result).toEqual(EXPECTED_RESULT);
      expect(requests[0].headers['content-type']).toBe(
        'application/octet-stream',
      );
      expect(requests[0].body).toBe('image');
    });

    it('uploads typed arrays as binary', async () => {
      const requests: Request[] = [];
      mockShrink(requests);
      mockOutput('get');

      const client = new TinyPNG('abc123');
      await client.compress(new TextEncoder().encode('_image_').subarray(1, 6));

      expect(requests[0].body).toBe('image');
    });

    it('uploads files as binary', async () => {
      const requests: Request[] = [];
      mockShrink(requests);
      mockOutput('get');

      const client = new TinyPNG('abc123');
      await client.compress(__filename);

      expect(requests[0].body).toBe(await readFile(__filename, 'utf8'));
    });
  });

  describe('Options', () => {
    let requests: Request[];

    beforeEach(() => {
      requests = [];
      mockShrink();
      mockOutput('post', requests);
    });

    it('preserves metadata', async () => {
      const client = new TinyPNG('abc123');
      const result = await client.compress(Buffer.from('image'), {
        preserve: ['copyright'],
      });

      expect(result).toEqual(EXPECTED_RESULT);
      expect(requests[0].body).toEqual({
        preserve: ['copyright'],
      });
    });

    it('resizes images', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        width: 123,
        height: 456,
        method: 'fit',
        preserve: ['copyright'],
      });

      expect(requests[0].body).toEqual({
        resize: {
          method: 'fit',
          width: 123,
          height: 456,
        },
        preserve: ['copyright'],
      });
    });

    it('converts images', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        convert: ['image/avif', 'image/webp'],
      });

      expect(requests[0].body).toEqual({
        convert: { type: ['image/avif', 'image/webp'] },
      });
    });

    it('converts transparent images with a background', async () => {
      const client = new TinyPNG('abc123');
      await client.compress(Buffer.from('image'), {
        convert: 'image/jpeg',
        background: '#ff0000',
      });

      expect(requests[0].body).toEqual({
        convert: { type: 'image/jpeg' },
        transform: { background: '#ff0000' },
      });
    });
  });

  describe('Errors', () => {
    it('throws account errors for invalid keys', async () => {
      api().post('/shrink').reply(401, {
        error: 'Unauthorized',
        message: 'Credentials are invalid.',
      });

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
    });

    it('throws client errors for invalid requests', async () => {
      mockShrink();
      api().post(OUTPUT_PATH).reply(400, {
        error: 'Flattening required',
        message: 'Image requires flattening',
      });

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

    it('keeps error bodies that are not JSON', async () => {
      mockShrink();
      api().get(OUTPUT_PATH).reply(502, 'Bad Gateway');

      const client = new TinyPNG('abc123', { retries: 0 });
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(ServerError);
      expect(error).toMatchObject({
        message: 'Request failed with status code 502',
        status: 502,
        response: { status: 502, data: Buffer.from('Bad Gateway') },
      });
    });

    it('throws connection errors for network problems', async () => {
      api().post('/shrink').twice().replyWithError('socket hang up');

      const client = new TinyPNG('abc123', { retryDelay: 0 });
      const error = await client.compress(Buffer.from('image')).catch((e) => e);

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe('Error while connecting: socket hang up');
      expect(nock.isDone()).toBe(true);
    });

    it('passes through errors not caused by the API', async () => {
      const client = new TinyPNG('abc123');

      await expect(client.compress('./does-not-exist.png')).rejects.toThrow(
        'ENOENT',
      );
    });
  });

  describe('Retries', () => {
    it('retries server errors once', async () => {
      mockShrink();
      api().get(OUTPUT_PATH).reply(503);
      mockOutput('get');

      const client = new TinyPNG('abc123', { retryDelay: 0 });

      expect(await client.compress(Buffer.from('image'))).toEqual(
        EXPECTED_RESULT,
      );
      expect(nock.isDone()).toBe(true);
    });

    it('supports a custom number of retries', async () => {
      const scope = api().post('/shrink').times(4).reply(500);

      const client = new TinyPNG('abc123', { retries: 3, retryDelay: 0 });

      await expect(client.compress(Buffer.from('image'))).rejects.toThrow(
        ServerError,
      );
      expect(scope.isDone()).toBe(true);
    });

    it('does not retry client errors', async () => {
      const scope = api()
        .post('/shrink')
        .times(2)
        .reply(415, { message: 'Unsupported' });

      const client = new TinyPNG('abc123', { retryDelay: 0 });

      await expect(client.compress(Buffer.from('image'))).rejects.toThrow(
        ClientError,
      );
      expect(scope.pendingMocks()).toHaveLength(1);
    });
  });

  describe('Validate', () => {
    it('accepts valid keys', async () => {
      const requests: Request[] = [];
      record(
        api()
          .post('/shrink')
          .reply(
            400,
            { error: 'Input missing', message: 'Input file is empty.' },
            { 'compression-count': '3' },
          ),
        requests,
      );

      const client = new TinyPNG('abc123');

      expect(await client.validate()).toEqual({ compressionCount: 3 });
      expect(requests[0].body).toBe('');
    });

    it('accepts keys that exceeded their monthly limit', async () => {
      api().post('/shrink').reply(
        429,
        {
          error: 'Too many requests',
          message: 'Your monthly limit has been exceeded.',
        },
        { 'compression-count': '500' },
      );

      const client = new TinyPNG('abc123');

      expect(await client.validate()).toEqual({ compressionCount: 500 });
    });

    it('rejects invalid keys', async () => {
      api().post('/shrink').reply(401, {
        error: 'Unauthorized',
        message: 'Credentials are invalid.',
      });

      const client = new TinyPNG('abc123');

      await expect(client.validate()).rejects.toThrow(AccountError);
    });
  });

  describe('Store', () => {
    it('stores images in cloud storage', async () => {
      const requests: Request[] = [];
      mockShrink();
      record(
        api().post(OUTPUT_PATH).reply(
          200,
          { status: 'success' },
          {
            location: 'https://storage.googleapis.com/bucket/image.webp',
            'compression-count': '7',
          },
        ),
        requests,
      );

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
        input: INPUT,
        compressionCount: 7,
      });
      expect(requests[0].body).toEqual({
        convert: { type: 'image/webp' },
        store: {
          service: 'gcs',
          gcp_access_token: 'token',
          path: 'bucket/image.webp',
        },
      });
    });
  });

  describe('Proxy', () => {
    let proxy: Server;
    let proxyUrl: string;
    let tunnels: { url?: string; headers: IncomingHttpHeaders }[];

    beforeEach(async () => {
      nock.restore();
      tunnels = [];
      proxy = createServer();
      proxy.on('connect', (req, socket) => {
        tunnels.push({ url: req.url, headers: req.headers });
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      });
      await new Promise<void>((resolve) =>
        proxy.listen(0, '127.0.0.1', resolve),
      );
      proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
      await new Promise((resolve) => proxy.close(resolve));
      nock.activate();
    });

    it('tunnels requests through the proxy', async () => {
      const client = new TinyPNG('abc123', {
        proxy: proxyUrl.replace('//', '//user:p%40ss@'),
        retries: 0,
      });
      const error = await client.validate().catch((e) => e);

      expect(error).toBeInstanceOf(ConnectionError);
      expect(error.message).toBe(
        'Error while connecting: Proxy responded with status code 403',
      );
      expect(tunnels).toEqual([
        {
          url: 'api.tinify.com:443',
          headers: expect.objectContaining({
            host: 'api.tinify.com:443',
            'proxy-authorization': `Basic ${Buffer.from('user:p@ss').toString('base64')}`,
          }),
        },
      ]);
    });

    it('uses the HTTPS_PROXY environment variable', async () => {
      vi.stubEnv('HTTPS_PROXY', proxyUrl);

      await new TinyPNG('abc123', { retries: 0 }).validate().catch(() => {});

      expect(tunnels).toHaveLength(1);
    });

    it('respects the NO_PROXY environment variable', () => {
      vi.stubEnv('HTTPS_PROXY', proxyUrl);
      vi.stubEnv('NO_PROXY', 'localhost,.tinify.com');

      const client = new TinyPNG('abc123');

      expect(
        (client as unknown as { options: { agent?: unknown } }).options.agent,
      ).toBeUndefined();
    });
  });
});
