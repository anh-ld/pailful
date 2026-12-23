// A small S3 server for tests only. It computes signatures itself, so it can't share a mistake with the app.
import { createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";

const KEYS = { TESTKEY: "test/secret+key", SECONDKEY: "second/secret" };
const KEEP_LIMIT = 32 * 1024 ** 2;
const HEADERS = ["content-type", "cache-control", "content-disposition", "content-encoding", "content-language", "expires"];

/** bucket -> key -> object */
const buckets = new Map();
const uploads = new Map();
let faults = [];
const log = [];
/** Each object read, with the byte it started from. */
const served = [];

const sha = (data) => createHash("sha256").update(data).digest("hex");
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const xml = (s) => String(s).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]);
const unxml = (s) =>
  s.replace(/&(?:#(\d+)|(\w+));/g, (_, n, name) => (n ? String.fromCodePoint(n) : { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[name]));

function put(bucket, key, body, meta = {}, extra = {}) {
  const object = { body, size: body.length, etag: createHash("md5").update(body).digest("hex"), modified: new Date(), meta, ...extra };
  buckets.get(bucket).set(key, object);
  return object;
}

function reset() {
  buckets.clear();
  uploads.clear();
  faults = [];
  log.length = served.length = 0;
  for (const name of ["alpha", "beta", "empty"]) buckets.set(name, new Map());
}
reset();

function checkSignature(req, url) {
  const query = [...url.searchParams].filter(([k]) => k !== "X-Amz-Signature");
  const presigned = url.searchParams.has("X-Amz-Signature");
  let credential, signed, given, date;
  if (presigned) {
    credential = url.searchParams.get("X-Amz-Credential");
    signed = url.searchParams.get("X-Amz-SignedHeaders");
    given = url.searchParams.get("X-Amz-Signature");
    date = url.searchParams.get("X-Amz-Date");
  } else {
    const m = /Credential=([^,]+), SignedHeaders=([^,]+), Signature=(\w+)/.exec(req.headers.authorization ?? "");
    if (!m) return "AccessDenied";
    [, credential, signed, given] = m;
    date = req.headers["x-amz-date"];
    for (const name of Object.keys(req.headers)) {
      if (name.startsWith("x-amz-") && !signed.split(";").includes(name)) return "AccessDenied";
    }
  }
  const [id, day, region, service] = credential.split("/");
  const secret = KEYS[id];
  if (!secret) return "InvalidAccessKeyId";
  const canonical = [
    req.method,
    url.rawPath,
    query.map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join("&"),
    ...signed.split(";").map((h) => `${h}:${(req.headers[h] ?? "").trim()}`),
    "",
    signed,
    presigned ? "UNSIGNED-PAYLOAD" : req.headers["x-amz-content-sha256"],
  ].join("\n");
  const key = [region, service, "aws4_request"].reduce((k, p) => createHmac("sha256", k).update(p).digest(), createHmac("sha256", "AWS4" + secret).update(day).digest());
  const expected = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", date, `${day}/${region}/${service}/aws4_request`, sha(canonical)].join("\n")).digest("hex");
  return expected === given ? null : "SignatureDoesNotMatch";
}

const metaOf = (headers) =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => HEADERS.includes(k) || k.startsWith("x-amz-meta-") || k === "x-amz-storage-class"));

async function readBody(req) {
  // Bodies past the limit are only hashed, so a huge upload needs no memory.
  const hash = createHash("sha256");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    hash.update(chunk);
    size += chunk.length;
    if (size <= KEEP_LIMIT) chunks.push(chunk);
    else chunks.length = 0;
  }
  return { body: size <= KEEP_LIMIT ? Buffer.concat(chunks) : null, size, sha: hash.digest("hex") };
}

const server = createServer(async (req, res) => {
  const [rawPath] = req.url.split("?");
  const url = new URL(req.url, "http://x");
  url.rawPath = rawPath;
  const answer = (status, body = "", headers = {}) => {
    res.writeHead(status, { "content-length": Buffer.byteLength(body), ...headers });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const fail = (status, code) => answer(status, `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code} (fake)</Message></Error>`);

  if (rawPath.startsWith("/_test/")) {
    const { body } = await readBody(req);
    const input = body.length ? JSON.parse(body) : {};
    const command = rawPath.slice(7);
    if (command === "reset") reset();
    if (command === "seed") for (const o of input) put(o.bucket, o.key, Buffer.from(o.base64 ?? o.text ?? "", o.base64 ? "base64" : "utf8"), o.meta ?? {});
    if (command === "many") for (let i = 0; i < input.count; i++) put(input.bucket, `${input.prefix}file-${String(i).padStart(5, "0")}.txt`, Buffer.from(String(i)));
    if (command === "faults") faults = input;
    if (command === "keys") return answer(200, JSON.stringify([...(buckets.get(input.bucket)?.entries() ?? [])].map(([key, o]) => ({ key, size: o.size, sha: o.sha ?? sha(o.body), meta: o.meta }))));
    if (command === "log") return answer(200, JSON.stringify({ log, served, uploads: uploads.size }));
    return answer(200, "{}");
  }

  const [, bucketPart, ...rest] = rawPath.split("/");
  const bucket = decodeURIComponent(bucketPart ?? "");
  const key = decodeURIComponent(rest.join("/"));
  const q = url.searchParams;
  log.push(`${req.method} ${bucket}/${key}${url.search ? "?" + [...q.keys()].join("&") : ""}`);

  const problem = checkSignature(req, url);
  if (problem) return req.resume(), fail(403, problem);

  const fault = faults.find((f) => f.method === req.method && (f.key === undefined || f.key === key) && (f.has === undefined || q.has(f.has)));
  if (fault) {
    if (fault.times !== undefined && --fault.times <= 0) faults.splice(faults.indexOf(fault), 1);
    if (fault.delay) await new Promise((r) => setTimeout(r, fault.delay));
    if (fault.drop) return req.socket.destroy();
    if (fault.code) return req.resume(), fail(fault.status ?? 500, fault.code);
  }

  if (!bucket) {
    return answer(200, `<ListAllMyBucketsResult><Buckets>${[...buckets.keys()].map((n) => `<Bucket><Name>${n}</Name><CreationDate>2024-01-01T00:00:00.000Z</CreationDate></Bucket>`).join("")}</Buckets></ListAllMyBucketsResult>`);
  }
  const objects = buckets.get(bucket);
  if (!objects) return req.resume(), fail(404, "NoSuchBucket");

  if (req.method === "GET" && !key) {
    const prefix = q.get("prefix") ?? "";
    const delimiter = q.get("delimiter");
    const max = Number(q.get("max-keys") ?? 1000);
    const names = new Map();
    for (const name of [...objects.keys()].sort()) {
      if (!name.startsWith(prefix)) continue;
      const cut = delimiter ? name.indexOf(delimiter, prefix.length) : -1;
      names.set(cut < 0 ? name : name.slice(0, cut + 1), cut < 0 ? "file" : "folder");
    }
    const all = [...names];
    const start = Number(q.get("continuation-token") ?? 0);
    const page = all.slice(start, start + max);
    const more = start + max < all.length;
    return answer(200, `<ListBucketResult><Prefix>${xml(prefix)}</Prefix><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + max}</NextContinuationToken>` : ""}${page
      .map(([name, kind]) => {
        if (kind === "folder") return `<CommonPrefixes><Prefix>${xml(name)}</Prefix></CommonPrefixes>`;
        const o = objects.get(name);
        return `<Contents><Key>${xml(name)}</Key><LastModified>${o.modified.toISOString()}</LastModified><ETag>"${o.etag}"</ETag><Size>${o.size}</Size><StorageClass>${o.meta["x-amz-storage-class"] ?? "STANDARD"}</StorageClass></Contents>`;
      })
      .join("")}</ListBucketResult>`);
  }

  if (req.method === "GET" || req.method === "HEAD") {
    const o = objects.get(key);
    if (!o) return fail(404, "NoSuchKey");
    if (req.headers["if-match"] && req.headers["if-match"] !== `"${o.etag}"`) return fail(412, "PreconditionFailed");
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const last = range?.[2] ? Number(range[2]) : o.size - 1;
    const body = range ? o.body.subarray(Number(range[1]), last + 1) : o.body;
    // An answer without the size, as a compressed one can be.
    if (fault?.noSize) return res.writeHead(200, { etag: `"${o.etag}"`, "last-modified": o.modified.toUTCString(), "transfer-encoding": "chunked" }), res.end();
    served.push(`${req.method} ${key} ${range?.[1] ?? 0}`);
    const where = range ? { "content-range": `bytes ${range[1]}-${last}/${o.size}` } : {};
    res.writeHead(range ? 206 : 200, { "content-length": body?.length ?? o.size, etag: `"${o.etag}"`, "last-modified": o.modified.toUTCString(), "content-type": "application/octet-stream", ...o.meta, ...where, ...(q.has("response-content-type") ? { "content-type": q.get("response-content-type") } : {}) });
    // The connection breaks after this many bytes.
    if (fault?.cut) return res.write(body.subarray(0, fault.cut), () => setTimeout(() => res.destroy(), 100));
    if (req.method === "HEAD") return res.end();
    if (!fault?.slow) return res.end(body);
    for (let i = 0; i < body.length && !res.destroyed; i += 65536) {
      res.write(body.subarray(i, i + 65536));
      await new Promise((r) => setTimeout(r, fault.slow));
    }
    return res.end();
  }

  const incoming = await readBody(req);
  const declared = req.headers["x-amz-content-sha256"];
  if (declared !== "UNSIGNED-PAYLOAD" && declared !== incoming.sha) return fail(400, "XAmzContentSHA256Mismatch");

  if (req.method === "POST" && q.has("delete")) {
    if (createHash("md5").update(incoming.body).digest("base64") !== req.headers["content-md5"]) return fail(400, "InvalidRequest");
    for (const m of incoming.body.toString().matchAll(/<Key>([\s\S]*?)<\/Key>/g)) objects.delete(unxml(m[1]));
    return answer(200, "<DeleteResult></DeleteResult>");
  }
  if (req.method === "POST" && q.has("uploads")) {
    const id = Math.random().toString(36).slice(2);
    uploads.set(id, { meta: metaOf(req.headers), parts: new Map() });
    return answer(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
  }
  const upload = q.has("uploadId") ? uploads.get(q.get("uploadId")) : null;
  if (q.has("uploadId") && !upload) return fail(404, "NoSuchUpload");
  if (req.method === "PUT" && upload) {
    upload.parts.set(Number(q.get("partNumber")), incoming);
    return answer(200, "", { etag: `"${incoming.sha.slice(0, 32)}"` });
  }
  if (req.method === "POST" && upload) {
    const listed = [...incoming.body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([\s\S]*?)<\/ETag>/g)];
    const parts = listed.map(([, n, etag]) => {
      const part = upload.parts.get(Number(n));
      return part && unxml(etag) === `"${part.sha.slice(0, 32)}"` ? part : null;
    });
    if (!parts.length || parts.includes(null)) return fail(400, "InvalidPart");
    uploads.delete(q.get("uploadId"));
    if (parts.every((p) => p.body)) put(bucket, key, Buffer.concat(parts.map((p) => p.body)), upload.meta);
    else put(bucket, key, Buffer.alloc(0), upload.meta, { size: parts.reduce((n, p) => n + p.size, 0), sha: parts.map((p) => p.sha).join() });
    // The work is done, but the answer gets lost.
    if (fault?.lost) return req.socket.destroy();
    return answer(200, "<CompleteMultipartUploadResult></CompleteMultipartUploadResult>");
  }
  if (req.method === "DELETE" && upload) return uploads.delete(q.get("uploadId")), answer(204);
  if (req.method === "PUT" && req.headers["x-amz-copy-source"]) {
    const [, from, ...path] = req.headers["x-amz-copy-source"].split("/");
    const source = buckets.get(decodeURIComponent(from))?.get(decodeURIComponent(path.join("/")));
    if (!source) return fail(404, "NoSuchKey");
    const replace = req.headers["x-amz-metadata-directive"] === "REPLACE";
    const { ["x-amz-storage-class"]: _, ...kept } = source.meta;
    const storage = req.headers["x-amz-storage-class"];
    put(bucket, key, source.body, replace ? metaOf(req.headers) : { ...kept, ...(storage && { "x-amz-storage-class": storage }) });
    return answer(200, "<CopyObjectResult></CopyObjectResult>");
  }
  if (req.method === "PUT") {
    put(bucket, key, incoming.body ?? Buffer.alloc(0), metaOf(req.headers), incoming.body ? {} : { size: incoming.size, sha: incoming.sha });
    return answer(200, "", { etag: `"${objects.get(key).etag}"` });
  }
  fail(405, "MethodNotAllowed");
});

server.listen(Number(process.argv[2] ?? 0), "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
