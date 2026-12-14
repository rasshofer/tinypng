import { isAxiosError } from 'axios';

export type ErrorResponse = {
  status: number;
  data: unknown;
  headers: Record<string, unknown>;
};

type ErrorOptions = {
  status?: number;
  type?: string;
  response?: ErrorResponse;
  cause?: unknown;
};

export class TinyPNGError extends Error {
  /** HTTP status code of the API response */
  readonly status?: number;
  /** Error type reported by the API, e.g. `Unauthorized` */
  readonly type?: string;
  /**
   * Raw API response
   * @deprecated Use `status`, `type`, and `message` instead
   */
  readonly response?: ErrorResponse;

  constructor(message: string, options: ErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.status = options.status;
    this.type = options.type;
    this.response = options.response;
  }
}

/** Invalid API key or exceeded limits (401 and 429) */
export class AccountError extends TinyPNGError {}

/** Invalid requests, e.g. unsupported images or options (other 4xx) */
export class ClientError extends TinyPNGError {}

/** Temporary API problems (5xx) */
export class ServerError extends TinyPNGError {}

/** Network problems and timeouts */
export class ConnectionError extends TinyPNGError {}

// Binary requests receive error bodies as buffers, so they are parsed into
// the same JSON structure all other requests receive
const parseBody = (data: unknown): unknown => {
  if (data instanceof ArrayBuffer) {
    data = Buffer.from(data);
  }

  if (Buffer.isBuffer(data)) {
    try {
      return JSON.parse(data.toString('utf8'));
    } catch {
      // Keep the original body if it is not JSON
    }
  }

  return data;
};

const getErrorClass = (status: number): typeof TinyPNGError => {
  if (status === 401 || status === 429) {
    return AccountError;
  }

  if (status >= 400 && status <= 499) {
    return ClientError;
  }

  if (status >= 500 && status <= 599) {
    return ServerError;
  }

  return TinyPNGError;
};

export const toError = (error: unknown): unknown => {
  if (!isAxiosError(error)) {
    return error;
  }

  if (!error.response) {
    return new ConnectionError(`Error while connecting: ${error.message}`, {
      cause: error,
    });
  }

  const { status, headers } = error.response;
  const data = parseBody(error.response.data);
  const body = (data && typeof data === 'object' ? data : {}) as {
    error?: string;
    message?: string;
  };
  const ErrorClass = getErrorClass(status);

  return new ErrorClass(body.message || error.message, {
    status,
    type: body.error,
    response: { status, data, headers: { ...headers } },
    cause: error,
  });
};
