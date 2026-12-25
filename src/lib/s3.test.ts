import { expect, test } from "nsh/test";
import { deleteObjects, headObject, listAll, listFolder, normalizeListing, parseBucketFilter, parseListPage, parseMultipartUploadsPage, presignedUrl, signedRequest } from "./s3";
import { encodeKey, presignGet, sha256Hex, signHeaders } from "./sigv4";
import type { S3Target } from "./types";

// The examples AWS publishes for Signature Version 4 with S3.
const aws = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
};
const origin = "https://examplebucket.s3.amazonaws.com";
const at = new Date("2013-05-24T00:00:00Z");

test("signs AWS's published GET, PUT and list examples", () => {
  const signatureOf = (request: Parameters<typeof signHeaders>[1]) =>
    signHeaders(aws, request, at).headers.authorization!.split("Signature=")[1];
  expect(
    signatureOf({ method: "GET", origin, path: "/test.txt", headers: { range: "bytes=0-9" }, payloadHash: sha256Hex("") }),
  ).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  expect(
    signatureOf({
      method: "PUT",
      origin,
      path: encodeKey("/test$file.text"),
      headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
      payloadHash: sha256Hex("Welcome to Amazon S3."),
    }),
  ).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  expect(
    signatureOf({
      method: "GET",
      origin,
      path: "/",
      query: { prefix: "J", "max-keys": "2" },
      payloadHash: sha256Hex(""),
    }),
  ).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
});

test("presigns AWS's published example", () => {
  expect(presignGet(aws, origin, "/test.txt", 86400, {}, at)).toContain(
    "X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
  );
});

const custom: S3Target = {
  ...aws,
  id: "1",
  name: "t",
  provider: "custom",
  endpoint: "http://localhost:9000/s3/",
  bucketFilter: null,
};

test("encodes a key once and keeps the endpoint's path", () => {
  expect(signedRequest(custom, "b", "a b+c%/é.txt").url).toBe("http://localhost:9000/s3/b/a%20b%2Bc%25/%C3%A9.txt");
});

test("addresses AWS buckets by host, except names with dots", () => {
  const target: S3Target = { ...custom, provider: "aws", endpoint: null, region: "eu-west-1" };
  expect(signedRequest(target, "b", "k").url).toBe("https://b.s3.eu-west-1.amazonaws.com/k");
  expect(signedRequest(target, "a.b", "k").url).toBe("https://s3.eu-west-1.amazonaws.com/a.b/k");
});

test("a read-only connection sends nothing that changes files", async () => {
  const target = { ...custom, readOnly: true };
  expect(signedRequest(target, "b", "k").url).toContain("/b/k");
  for (const method of ["PUT", "POST", "DELETE"]) expect(() => signedRequest(target, "b", "k", { method })).toThrow("read-only");
  await expect(deleteObjects(target, "b", ["k"])).rejects.toThrow("read-only");
});

test("a request the server never answers ends", async () => {
  const [realFetch, realTimeout] = [globalThis.fetch, AbortSignal.timeout];
  const limits: number[] = [];
  AbortSignal.timeout = (ms) => (limits.push(ms), realTimeout.call(AbortSignal, 5));
  globalThis.fetch = ((_: string, { signal }: RequestInit) => new Promise((__, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))) as typeof fetch;
  try {
    for (const signal of [undefined, new AbortController().signal]) expect((await headObject(custom, "b", "k", signal).catch((e) => e)).name).toBe("TimeoutError");
    // Once each: a server that is silent for minutes is not asked again.
    expect(limits).toEqual([120_000, 120_000]);
  } finally {
    globalThis.fetch = realFetch;
    AbortSignal.timeout = realTimeout;
  }
});

test("a listing with a key outside the folder is refused", async () => {
  const realFetch = globalThis.fetch;
  const answer = (...keys: string[]) => {
    const body = `<ListBucketResult>${keys.map((key) => `<Contents><Key>${key}</Key><Size>1</Size></Contents>`).join("")}</ListBucketResult>`;
    globalThis.fetch = (async () => new Response(body)) as unknown as typeof fetch;
  };
  try {
    answer("photos/", "photos/a.txt");
    expect((await listAll(custom, "b", "photos/")).map(({ key }) => key)).toEqual(["photos/", "photos/a.txt"]);
    answer("photos/a.txt", "backup.db");
    for (const list of [listAll, listFolder]) await expect(list(custom, "b", "photos/")).rejects.toThrow('"backup.db", which is not in "photos/"');
    globalThis.fetch = (async () => new Response("<ListBucketResult><CommonPrefixes><Prefix>backups/</Prefix></CommonPrefixes></ListBucketResult>")) as unknown as typeof fetch;
    await expect(listFolder(custom, "b", "photos/")).rejects.toThrow('"backups/", which is not in "photos/"');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("reads a listing page and turns placeholders into folders", () => {
  const page = parseListPage(
    `<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Prefix>p/</Prefix>
     <IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;1</NextContinuationToken>
     <Contents><Key>p/</Key><Size>0</Size></Contents>
     <Contents><Key>p/x/</Key><Size>0</Size></Contents>
     <Contents><Key>p/a &amp; &#233;.txt</Key><LastModified>2024-01-01T00:00:00.000Z</LastModified><Size>12</Size><StorageClass>STANDARD</StorageClass></Contents>
     <CommonPrefixes><Prefix>p/x/</Prefix></CommonPrefixes><CommonPrefixes><Prefix>p/y/</Prefix></CommonPrefixes></ListBucketResult>`,
  );
  expect(page.next).toBe("t&1");
  expect(normalizeListing(page, "p/")).toEqual({
    folders: ["p/x/", "p/y/"],
    files: [{ key: "p/a & é.txt", size: 12, lastModified: "2024-01-01T00:00:00.000Z", storageClass: "STANDARD" }],
  });
});

test("splits a bucket list on every separator, in order", () => {
  expect(parseBucketFilter("a, b;c\nd")).toEqual(["a", "b", "c", "d"]);
  expect(parseBucketFilter("  ")).toBe(null);
});

test("supports pathStyle toggle and custom presigned expiry", () => {
  const awsPathStyle: S3Target = { ...custom, provider: "aws", endpoint: null, region: "eu-west-1", pathStyle: true };
  expect(signedRequest(awsPathStyle, "b", "k").url).toBe("https://s3.eu-west-1.amazonaws.com/b/k");
  const customVhost: S3Target = { ...custom, endpoint: "https://s3.example.com", pathStyle: false };
  expect(signedRequest(customVhost, "mybucket", "k").url).toBe("https://mybucket.s3.example.com/k");
  expect(presignedUrl(custom, "b", "k", undefined, 900)).toContain("X-Amz-Expires=900");
});

test("parses multipart upload listings", () => {
  const page = parseMultipartUploadsPage(
    `<ListMultipartUploadsResult><IsTruncated>true</IsTruncated><NextKeyMarker>a.bin</NextKeyMarker><NextUploadIdMarker>u1</NextUploadIdMarker>
     <Upload><Key>a.bin</Key><UploadId>u1</UploadId><Initiated>2026-01-01T00:00:00.000Z</Initiated></Upload></ListMultipartUploadsResult>`,
  );
  expect(page).toEqual({
    uploads: [{ key: "a.bin", uploadId: "u1", initiated: "2026-01-01T00:00:00.000Z" }],
    truncated: true,
    nextKeyMarker: "a.bin",
    nextUploadIdMarker: "u1",
  });
});
