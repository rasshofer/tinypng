import { readFile } from 'fs/promises';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TinyPNG } from '.';

const { mocked } = jest;

jest.mock('axios');

import axios from 'axios';

const createMock = mocked(axios.create);
const postMock = mocked(axios.post);
const getMock = mocked(axios.get);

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
    width: 530,
    height: 300,
  },
  compressionCount: 42,
};

beforeEach(() => {
  createMock.mockReset();
  postMock.mockReset();
  getMock.mockReset();
  createMock.mockImplementation(() => axios);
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
    it('parses binary error bodies', async () => {
      mockShrink();
      postMock.mockRejectedValueOnce({
        response: {
          status: 400,
          data: Buffer.from(
            JSON.stringify({
              error: 'Flattening required',
              message: 'Image requires flattening',
            }),
          ),
        },
      });

      const client = new TinyPNG('abc123');
      await expect(
        client.compress(Buffer.from('image'), { convert: 'image/jpeg' }),
      ).rejects.toEqual({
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
      getMock.mockRejectedValueOnce({
        response: { status: 502, data: Buffer.from('Bad Gateway') },
      });

      const client = new TinyPNG('abc123');
      await expect(client.compress(Buffer.from('image'))).rejects.toEqual({
        response: { status: 502, data: Buffer.from('Bad Gateway') },
      });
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
