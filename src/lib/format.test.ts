import { expect, test } from "nsh/test";
import { formatSize, kindOf } from "./format";

test("sizes and kinds read as in Finder", () => {
  expect([0, 1, 870, 5120, 999_600].map(formatSize)).toEqual(["0 bytes", "1 byte", "870 bytes", "5 KB", "1 MB"]);
  expect(["text/plain; charset=utf-8", "image/png", "application/x-odd"].map(kindOf)).toEqual(["Plain Text", "PNG image", "application/x-odd"]);
});
