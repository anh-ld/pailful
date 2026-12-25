import { expect, test } from "nsh/test";
import { formatEta, formatSize, formatSpeed, kindOf } from "./format";

test("sizes and kinds read as in Finder", () => {
  expect([0, 1, 870, 5120, 999_600].map(formatSize)).toEqual(["0 bytes", "1 byte", "870 bytes", "5 KB", "1 MB"]);
  expect(["text/plain; charset=utf-8", "image/png", "application/x-odd"].map(kindOf)).toEqual(["Plain Text", "PNG image", "application/x-odd"]);
});

test("transfer speed and eta read concisely", () => {
  expect([0, 512, 1_500_000].map(formatSpeed)).toEqual(["0 bytes/s", "512 bytes/s", "1.5 MB/s"]);
  expect([0.4, 14, 130, 3900].map(formatEta)).toEqual(["< 1s", "14s", "2m 10s", "1h 5m"]);
});
