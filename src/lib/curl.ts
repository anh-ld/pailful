import process from "process";
import { readFile } from "fs/promises";
import { errorFrom, S3Error } from "./s3";
import type { SignedRequest } from "./sigv4";

const CURL = "/usr/bin/curl";

/** A quoted value for curl's config format: a key or a file name can hold quotes and newlines. */
export function quote(value: string) {
  if (value.includes("\0")) throw new Error("A name can't contain a NUL character.");
  const escapes: Record<string, string> = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t", "\v": "\\v" };
  return `"${value.replace(/[\\"\n\r\t\v]/g, (c) => escapes[c]!)}"`;
}

interface CurlOptions {
  signal?: AbortSignal;
  /** Gets 0 to 1 while a file uploads. */
  onProgress?: (fraction: number) => void;
}

type Options = (readonly [string, string?])[];

/** Runs curl with its options on stdin, so signed headers never show in the process list. A connection that broke still leaves its `out`. */
function run(options: Options, { signal, onProgress }: CurlOptions): Promise<{ out: string; problem?: S3Error }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    // -q: the user's ~/.curlrc must not change what the app sends.
    const child = process.spawn(CURL, ["-q", "-K", "-"], { stdin: "pipe" });
    let out = "";
    let err = "";
    const stop = () => child.kill();
    signal?.addEventListener("abort", stop);
    child.on("stdout", (text) => (out += text));
    child.on("stderr", (text) => {
      err = (err + text).slice(-2000);
      const percent = onProgress && [...text.matchAll(/(\d+(?:\.\d+)?)%/g)].pop();
      if (percent) onProgress(Number(percent[1]) / 100);
    });
    child.on("exit", ({ code }) => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) return reject(signal.reason);
      if (code === 0) return resolve({ out });
      const message = /curl: \(\d+\) (.+)/.exec(err)?.[1] ?? `curl stopped with code ${code}.`;
      resolve({ out, problem: new S3Error("Network", message) });
    });
    const config = [
      ["globoff"],
      ["connect-timeout", "20"],
      // Gives up on a connection that has moved nothing for a minute.
      ["speed-limit", "1"],
      ["speed-time", "60"],
      ...options,
    ] as const;
    child.write(config.map(([name, value]) => (value === undefined ? `${name}\n` : `${name} = ${quote(value)}\n`)).join(""));
    child.end();
  });
}

async function curl(options: Options, more: CurlOptions) {
  const { out, problem } = await run(options, more);
  if (problem) throw problem;
  return out;
}

const requestOptions = ({ url, headers }: SignedRequest) => [
  ["url", url] as const,
  ...Object.entries(headers).map(([name, value]) => ["header", `${name}: ${value}`] as const),
];

/** Streams a file from disk as the body of a signed PUT. Resolves with the answer's ETag. */
export async function uploadFile(request: SignedRequest, path: string, options: CurlOptions = {}): Promise<string> {
  const out = await curl(
    [
      ...requestOptions(request),
      ["header", "Expect:"],
      ["upload-file", path],
      ["progress-bar"],
      ["write-out", "\n%{http_code} %header{etag}"],
    ],
    options,
  );
  const end = out.lastIndexOf("\n");
  const [status, etag = ""] = out.slice(end + 1).split(" ");
  if (!status?.startsWith("2")) throw errorFrom(Number(status), out.slice(0, end));
  return etag;
}

/** The version of an object that the start of a file came from; empty when there is nothing to go on from. */
export interface Started {
  etag: string;
}

/**
 * Streams a signed GET into `path`. After a lost connection, another call with the same `started` goes on from
 * where the file ends, unless the object changed. On an HTTP error `path` can hold the error, so callers give a temporary file.
 */
export async function downloadFile(request: SignedRequest, path: string, started: Started, options: CurlOptions = {}) {
  const goesOn = !!started.etag;
  const { out, problem } = await run(
    [
      ...requestOptions(request),
      ["output", path],
      ["silent"],
      ["show-error"],
      ["write-out", "%{http_code} %header{etag}"],
      // "fail" keeps the text of an error out of the file.
      ...(goesOn ? ([["continue-at", "-"], ["fail"], ["header", `If-Match: ${started.etag}`]] as const) : []),
    ],
    options,
  );
  const [code = "", etag = ""] = out.split(" ");
  const status = Number(code);
  if (goesOn && (status === 200 || status === 412 || status === 416)) {
    // The object is another one now, or the server only sends whole files.
    started.etag = "";
    throw new S3Error("Network", "The download has to start over.");
  }
  if (status >= 300) throw errorFrom(status, goesOn ? "" : await readFile(path, "utf8").catch(() => ""));
  // A weak ETag ("W/…") does not promise the same bytes.
  if (problem && !goesOn && etag.startsWith('"')) started.etag = etag;
  if (problem) throw problem;
}

/** Copies bytes `start` to `end` (inclusive) of a file into another: nsh reads files whole, curl can read a range. */
export async function copyRange(from: string, start: number, end: number, to: string, options: CurlOptions = {}) {
  const url = `file://${from.split("/").map(encodeURIComponent).join("/")}`;
  await curl([["url", url], ["range", `${start}-${end}`], ["output", to], ["silent"], ["show-error"]], options);
}
