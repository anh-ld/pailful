import { expect, test } from "nsh/test";
import { formatJsonPreview, parseDelimited } from "./preview";

test("formats valid JSON and rejects invalid JSON", () => {
  expect(formatJsonPreview('{"a":1,"b":[2,3]}')).toBe('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');
  expect(formatJsonPreview("{broken")).toBe(null);
});

test("parses CSV and TSV with quotes and caps rows", () => {
  expect(parseDelimited('name,note\n"Ada, L.","says ""hi"""\nBob,plain\n', ",")).toEqual([
    ["name", "note"],
    ["Ada, L.", 'says "hi"'],
    ["Bob", "plain"],
  ]);
  expect(parseDelimited("a\tb\r\n1\t2\r\n3\t4", "\t", 2)).toEqual([
    ["a", "b"],
    ["1", "2"],
  ]);
});
