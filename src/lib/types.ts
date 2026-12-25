export type Provider = "aws" | "r2" | "hetzner" | "b2" | "spaces" | "wasabi" | "minio" | "tigris" | "scaleway" | "custom";
export type ConnectionColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

export const CONNECTION_COLORS: Record<ConnectionColor, { label: string; hex: string }> = {
  red: { label: "Red", hex: "#ff3b30" },
  orange: { label: "Orange", hex: "#ff9500" },
  yellow: { label: "Yellow", hex: "#ffcc00" },
  green: { label: "Green", hex: "#34c759" },
  blue: { label: "Blue", hex: "#007aff" },
  purple: { label: "Purple", hex: "#af52de" },
};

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
  /** Use path-style URLs (endpoint/bucket/key) instead of virtual-hosted style. Defaults to true for custom endpoints. */
  pathStyle?: boolean;
  /** Optional color tag shown beside the connection name. */
  color?: ConnectionColor | null;
  /** Bucket names pinned to the top of the sidebar and grid. */
  pinnedBuckets?: string[];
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
