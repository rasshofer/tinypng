export type ClientOptions = {
  /** Request timeout in milliseconds */
  timeout: number;
  /** Number of retries for network problems and server errors */
  retries: number;
  /** Delay between retries in milliseconds */
  retryDelay: number;
  /** Proxy URL, e.g. `http://user:pass@192.168.0.1:8080` */
  proxy: string;
};

export type ImageType =
  | 'image/avif'
  | 'image/jxl'
  | 'image/webp'
  | 'image/jpeg'
  | 'image/jpg'
  | 'image/png';

export type ResizeConfig = {
  method: 'scale' | 'fit' | 'cover' | 'thumb';
  width: number;
  height: number;
};

export type PreserveConfig = {
  preserve: ('copyright' | 'creation' | 'location')[];
};

export type ConvertConfig = {
  convert: ImageType | ImageType[] | '*/*';
  background: 'white' | 'black' | `#${string}`;
};

export type Config = Partial<ResizeConfig> &
  Partial<PreserveConfig> &
  Partial<ConvertConfig>;

export type S3StoreConfig = {
  service: 's3';
  aws_access_key_id: string;
  aws_secret_access_key: string;
  region: string;
  path: string;
  headers?: Record<string, string>;
  acl?: 'public-read' | 'no-acl';
};

export type GCSStoreConfig = {
  service: 'gcs';
  gcp_access_token: string;
  path: string;
  headers?: Record<string, string>;
};

export type StoreConfig = S3StoreConfig | GCSStoreConfig;

export type ShrinkResult = {
  input: {
    size: number;
    type: string;
  };
};

export type ImageInfo = {
  size: number;
  type: string;
};

export type Result = {
  data: Buffer;
  /** Size of the original image, same as `input.size` */
  size: number;
  /** Type of the original image, same as `input.type` */
  type: string;
  input: ImageInfo;
  output: ImageInfo & {
    /** File extension matching the output type, e.g. `webp` */
    extension: string;
    width: number;
    height: number;
  };
  compressionCount?: number;
};

export type StoreResult = {
  location: string;
  input: ImageInfo;
  compressionCount?: number;
};

export type ValidateResult = {
  compressionCount?: number;
};
