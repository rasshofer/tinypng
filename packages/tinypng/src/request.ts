import { IncomingHttpHeaders, request as httpRequest } from 'http';
import { Agent, AgentOptions, request as httpsRequest } from 'https';
import { Duplex } from 'stream';
import { connect } from 'tls';
import { ConnectionError, toError } from './errors';

export const API_URL = 'https://api.tinify.com';

export type Response = {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
};

export type RequestOptions = {
  auth: string;
  timeout: number;
  agent?: Agent;
};

// Tunnels HTTPS requests through HTTP(S) proxies using CONNECT
class ProxyAgent extends Agent {
  constructor(private proxy: URL) {
    super({ keepAlive: true });
  }

  createConnection(
    options: AgentOptions & { host?: string; servername?: string },
    callback: (error: Error | null, socket?: Duplex) => void,
  ): undefined {
    const { hostname, port, protocol, username, password } = this.proxy;
    const target = `${options.host}:${options.port ?? 443}`;
    const request = (protocol === 'https:' ? httpsRequest : httpRequest)({
      host: hostname,
      port: port || (protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: target,
      agent: false,
      headers: {
        Host: target,
        ...(username
          ? {
              'Proxy-Authorization': `Basic ${Buffer.from(
                `${decodeURIComponent(username)}:${decodeURIComponent(password)}`,
              ).toString('base64')}`,
            }
          : {}),
      },
    });

    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        callback(
          new Error(`Proxy responded with status code ${response.statusCode}`),
        );
        return;
      }

      callback(
        null,
        connect({ socket, servername: options.servername || options.host }),
      );
    });
    request.once('error', (error) => callback(error));
    request.end();

    return undefined;
  }
}

const getEnvProxy = (): string | undefined => {
  const { env } = process;
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  const noProxy = (env.NO_PROXY || env.no_proxy || '')
    .split(/[\s,]+/)
    .filter(Boolean);
  const { hostname } = new URL(API_URL);
  const bypass = noProxy.some(
    (entry) =>
      entry === '*' ||
      hostname === entry.replace(/^\*?\./, '') ||
      hostname.endsWith(`.${entry.replace(/^\*?\./, '')}`),
  );

  return bypass ? undefined : proxy;
};

export const createAgent = (proxy?: string): Agent | undefined => {
  const url = proxy ?? getEnvProxy();
  return url ? new ProxyAgent(new URL(url)) : undefined;
};

export const request = (
  method: 'GET' | 'POST',
  path: string,
  body: Buffer | object | undefined,
  options: RequestOptions,
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const isBinary = Buffer.isBuffer(body);
    const data =
      body === undefined || isBinary ? body : Buffer.from(JSON.stringify(body));

    const req = httpsRequest(new URL(path, API_URL), {
      method,
      agent: options.agent,
      headers: {
        Authorization: `Basic ${Buffer.from(`api:${options.auth}`).toString('base64')}`,
        ...(data
          ? {
              'Content-Type': isBinary
                ? 'application/octet-stream'
                : 'application/json',
              'Content-Length': data.length,
            }
          : {}),
      },
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      req.destroy();
    }, options.timeout);

    const fail = (cause: Error) => {
      const error = timedOut
        ? new Error(`timeout of ${options.timeout}ms exceeded`, { cause })
        : cause;
      clearTimeout(timer);
      reject(
        new ConnectionError(`Error while connecting: ${error.message}`, {
          cause: error,
        }),
      );
    };

    req.once('error', fail);
    req.once('response', (res) => {
      const chunks: Buffer[] = [];

      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.once('error', fail);
      res.once('end', () => {
        clearTimeout(timer);

        const response = {
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        };

        if (response.status >= 200 && response.status <= 299) {
          resolve(response);
        } else {
          reject(toError(response));
        }
      });
    });
    req.end(data);
  });
