import { createHash, createHmac } from "crypto";

export const UNSIGNED = "UNSIGNED-PAYLOAD";

export interface Signing {
  accessKeyId: string;
  secret: string;
  region: string;
}

export interface SignedRequest {
  url: string;
  headers: Record<string, string>;
}

/** Percent-encodes as SigV4 asks: everything but unreserved characters. */
export const encode = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export const encodeKey = (key: string) => key.split("/").map(encode).join("/");

export const sha256Hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

const hmac = (key: string | Uint8Array, data: string) => createHmac("sha256", key).update(data).digest();

const canonicalQuery = (query: Record<string, string>) =>
  Object.entries(query)
    .map(([name, value]) => [encode(name), encode(value)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");

const timestamp = (now: Date) => now.toISOString().replace(/[-:]|\.\d{3}/g, "");

function signature(signing: Signing, amzDate: string, scope: string, canonical: string) {
  const [day, region, service, end] = scope.split("/") as [string, string, string, string];
  const key = [region, service, end].reduce<Uint8Array>((k, part) => hmac(k, part), hmac(`AWS4${signing.secret}`, day));
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
  return createHmac("sha256", key).update(toSign).digest("hex");
}

/** Signs a request with an Authorization header. `path` is already encoded. */
export function signHeaders(
  signing: Signing,
  request: {
    method: string;
    origin: string;
    path: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    payloadHash: string;
  },
  now = new Date(),
): SignedRequest {
  const amzDate = timestamp(now);
  const host = request.origin.replace(/^https?:\/\//, "");
  const headers: Record<string, string> = {
    ...request.headers,
    "x-amz-content-sha256": request.payloadHash,
    "x-amz-date": amzDate,
  };
  const all = Object.entries({ ...headers, host })
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/ +/g, " ")] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signed = all.map(([name]) => name).join(";");
  const query = canonicalQuery(request.query ?? {});
  const canonical = [
    request.method,
    request.path,
    query,
    ...all.map(([name, value]) => `${name}:${value}`),
    "",
    signed,
    request.payloadHash,
  ].join("\n");
  const scope = `${amzDate.slice(0, 8)}/${signing.region}/s3/aws4_request`;
  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${signing.accessKeyId}/${scope}, SignedHeaders=${signed}, ` +
    `Signature=${signature(signing, amzDate, scope, canonical)}`;
  return { url: `${request.origin}${request.path}${query && `?${query}`}`, headers };
}

/** A GET link that works without credentials for `expires` seconds. */
export function presignGet(signing: Signing, origin: string, path: string, expires: number, extra: Record<string, string> = {}, now = new Date()) {
  const amzDate = timestamp(now);
  const scope = `${amzDate.slice(0, 8)}/${signing.region}/s3/aws4_request`;
  const query = canonicalQuery({
    ...extra,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${signing.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  });
  const host = origin.replace(/^https?:\/\//, "");
  const canonical = ["GET", path, query, `host:${host}`, "", "host", UNSIGNED].join("\n");
  return `${origin}${path}?${query}&X-Amz-Signature=${signature(signing, amzDate, scope, canonical)}`;
}
