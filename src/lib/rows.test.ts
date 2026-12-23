import { expect, test } from "nsh/test";
import { buildRows, totalSize, withSelected, type Level, type Sort } from "./rows";

const file = (key: string, size = 1) => ({ key, size, lastModified: null, storageClass: null });
const ready = (folders: string[], files: ReturnType<typeof file>[]): Level => ({ state: "ready", listing: { folders, files } });
const levels = { "": ready(["b/", "a/"], [file("z.txt", 5), file("y.txt", 9)]), "a/": ready([], [file("a/deep.txt")]) };
const keys = (sort: Sort, filter = "", open: string[] = []) => buildRows(levels, new Set(open), "", sort, filter).map((row) => row.key);

test("folders come before files in every order", () => {
  expect(keys({ key: "name", direction: "ascending" })).toEqual(["a/", "b/", "y.txt", "z.txt"]);
  expect(keys({ key: "size", direction: "descending" })).toEqual(["a/", "b/", "y.txt", "z.txt"]);
  expect(keys({ key: "size", direction: "ascending" })).toEqual(["a/", "b/", "z.txt", "y.txt"]);
});

test("an open folder can hold more items than a call takes arguments", () => {
  const many = { "": ready(["a/"], []), "a/": ready([], Array.from({ length: 70_000 }, (_, i) => file(`a/${i}`))) };
  expect(buildRows(many, new Set(["a/"]), "", { key: "size", direction: "ascending" }, "").length).toBe(70_001);
});

test("the filter keeps a folder whose open content matches", () => {
  const sort: Sort = { key: "name", direction: "ascending" };
  expect(keys(sort, "deep", ["a/"])).toEqual(["a/", "a/deep.txt"]);
  expect(keys(sort, "deep")).toEqual([]);
});

test("a folder and its content are never selected together", () => {
  expect([...withSelected(new Set(["a/x", "a/y", "b"]), ["a/"])]).toEqual(["b", "a/"]);
  expect([...withSelected(new Set(["a/", "b"]), ["a/x"])]).toEqual(["b", "a/x"]);
  expect([...withSelected(new Set(["c"]), ["a/", "a/x", "a/d/", "a/d/y", "b"])]).toEqual(["c", "a/", "b"]);
});

test("a total counts only the rows asked for, and waits for the size of a folder", () => {
  const rows = buildRows(levels, new Set(["a/"]), "", { key: "name", direction: "ascending" }, "");
  const total = (keys: string[], sizes: Record<string, number | "loading"> = {}) => totalSize(rows, new Set(keys), (key) => sizes[key]);
  expect(total(["y.txt", "z.txt"])).toBe(14);
  expect(total(["a/", "z.txt"])).toBe(null);
  expect(total(["a/", "z.txt"], { "a/": "loading" })).toBe(null);
  expect(total(["a/", "z.txt"], { "a/": 100 })).toBe(105);
  expect(total([])).toBe(null);
});
