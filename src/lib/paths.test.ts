import { expect, test } from "nsh/test";
import { quote } from "./curl";
import { copyProblem, localPath, parentPrefix, parseS3Path, publicAddress, publicUrl, withScheme } from "./paths";
import type { Connection } from "./types";

const connection = (id: string, endpoint: string): Connection => ({
  id, endpoint, name: id, provider: "custom", region: "us-east-1", accessKeyId: "k", bucketFilter: null,
});

test("keeps downloads inside the chosen folder", () => {
  expect(localPath("/tmp/d", "a/b c.txt")).toBe("/tmp/d/a/b c.txt");
  for (const key of ["../x", "a/../../x", "/x", "a//b", "a/.", 'x"\noutput = "/tmp/y'])
    expect(() => localPath("/tmp/d", key)).toThrow();
});

test("a name cannot add curl options", () => {
  expect(quote('a"\noutput = "x\\')).toBe('"a\\"\\noutput = \\"x\\\\"');
});

test("finds the folder of a key", () => {
  expect(["a", "a/b", "a/b/", "a/b/c"].map(parentPrefix)).toEqual(["", "a/", "a/", "a/b/"]);
});

test("rejects copying items onto or into themselves, also through another connection", () => {
  const one = { connection: connection("1", "http://s3.test"), bucket: "b" };
  const alias = { connection: connection("2", "http://S3.test/"), bucket: "b" };
  for (const to of [one, alias]) {
    expect(copyProblem(one, ["p/f.txt"], to, "p/")).toContain("already in this folder");
    expect(copyProblem(one, ["p/a/"], to, "p/a/b/")).toContain("inside");
    expect(copyProblem(one, ["p/a/"], to, "p/ab/")).toBe(null);
  }
  expect(copyProblem(one, ["p/f.txt"], { ...one, bucket: "c" }, "p/")).toBe(null);
  expect(copyProblem(one, ["p/f.txt"], { ...one, connection: connection("3", "http://other.test") }, "p/")).toBe(null);
});

test("an address gets https:// only when it has no scheme", () => {
  expect(["s3.example.com", "localhost:9000", "http://a.test"].map(withScheme)).toEqual(["https://s3.example.com", "https://localhost:9000", "http://a.test"]);
});

test("a public address is cleaned up, and links under it are encoded", () => {
  expect(publicAddress(" cdn.example.com/ ")).toBe("https://cdn.example.com");
  expect(publicAddress("http://localhost:9000/files//")).toBe("http://localhost:9000/files");
  for (const bad of ["", "ftp://a.com", "https://a.com/?x=1", "not a host"]) expect(publicAddress(bad)).toBe(null);
  expect(publicUrl("https://cdn.example.com", "a b/é#1.png")).toBe("https://cdn.example.com/a%20b/%C3%A9%231.png");
});

test("parses folder paths and s3:// URIs", () => {
  expect(parseS3Path("")).toEqual({ prefix: "" });
  expect(parseS3Path("  /docs/2026 ")).toEqual({ bucket: undefined, prefix: "docs/2026/" });
  expect(parseS3Path("s3://my-bucket")).toEqual({ bucket: "my-bucket", prefix: "" });
  expect(parseS3Path("s3://my-bucket/")).toEqual({ bucket: "my-bucket", prefix: "" });
  expect(parseS3Path("s3://my-bucket/a/b")).toEqual({ bucket: "my-bucket", prefix: "a/b/" });
  expect(parseS3Path("s3://my-bucket/a/b/")).toEqual({ bucket: "my-bucket", prefix: "a/b/" });
});
