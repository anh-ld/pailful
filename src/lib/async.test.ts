import { expect, test } from "nsh/test";
import { retrying } from "./async";
import { isTemporary, S3Error } from "./s3";

const failing = (error: unknown) => {
  const work = async () => {
    work.calls++;
    throw error;
  };
  work.calls = 0;
  return work;
};

test("retries only what can pass, and gives up in the end", async () => {
  const signal = new AbortController().signal;
  for (const [error, calls] of [
    [new TypeError("Network request failed"), 4],
    [new S3Error("Network", "reset"), 4],
    [new S3Error("SlowDown", "wait", 503), 4],
    [new S3Error("InternalError", "in a 200 answer", 200), 4],
    [new S3Error("AccessDenied", "no", 403), 1],
  ] as const) {
    const work = failing(error);
    expect(await retrying(work, isTemporary, signal, [1, 1, 1]).catch((e) => e)).toBe(error);
    expect(work.calls).toBe(calls);
  }
});

test("a cancel ends the wait at once", async () => {
  const abort = new AbortController();
  const work = failing(new TypeError("Network request failed"));
  const ended = retrying(work, isTemporary, abort.signal, [60_000]).catch((e) => e.name);
  setTimeout(() => abort.abort(), 5);
  expect(await ended).toBe("AbortError");
  expect(work.calls).toBe(1);
});
