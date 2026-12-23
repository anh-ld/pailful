export type Provider = "aws" | "r2" | "hetzner" | "custom";

export interface Connection {
  id: string;
  name: string;
  provider: Provider;
  endpoint: string | null;
  region: string;
  accessKeyId: string;
  /** Bucket names as the user typed them; null lists every bucket. */
  bucketFilter: string | null;
  /** Nothing in its buckets can be changed from here. */
  readOnly?: boolean;
  /** The address each public bucket is served from, by bucket name. */
  publicUrls?: Record<string, string>;
}

/** A connection with its secret, as requests need it. */
export interface S3Target extends Connection {
  secret: string;
}

export interface BucketInfo {
  name: string;
  createdAt: string | null;
}

export interface ObjectInfo {
  key: string;
  size: number;
  lastModified: string | null;
  storageClass: string | null;
}

/** One folder level: `folders` are full keys ending in "/". */
export interface Listing {
  folders: string[];
  files: ObjectInfo[];
}

export interface ObjectMetadata {
  size: number;
  lastModified: string | null;
  etag: string | null;
  storageClass: string | null;
  contentType: string | null;
  cacheControl: string | null;
  contentDisposition: string | null;
  contentEncoding: string | null;
  contentLanguage: string | null;
  expires: string | null;
  /** Custom metadata, names without the x-amz-meta- prefix. */
  metadata: Record<string, string>;
}
