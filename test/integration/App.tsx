import { mkdir, readdir, readFile, writeFile } from "fs/promises";
import { createHash, randomBytes } from "crypto";
import { mount, signal, Text, View } from "nsh";
import process from "process";
import { friendlyConnectionError } from "../../src/lib/connection-errors";
import { filesUnder } from "../../src/lib/files";
import * as s3 from "../../src/lib/s3";
import * as browser from "../../src/stores/browser";
import * as commands from "../../src/stores/commands";
import * as connections from "../../src/stores/connections";
import { toasts } from "../../src/stores/toasts";
import * as transfers from "../../src/stores/transfers";

const server = process.env.PF_S3!;
const files = process.env.PF_FILES!;
// Four suites, side by side: each has a server of its own.
const suite = process.env.PF_SUITE as "main" | "moves" | "network" | "huge";
const lines = signal<string[]>([]);

const ask = async (command: string, input: unknown = {}) =>
  (await fetch(`${server}/_test/${command}`, { method: "POST", body: JSON.stringify(input) })).json();
const keysIn = async (bucket: string, prefix = ""): Promise<{ key: string; size: number; sha: string; meta: Record<string, string> }[]> =>
  (await ask("keys", { bucket })).filter((o: { key: string }) => o.key.startsWith(prefix));
const names = async (bucket: string, prefix = "") => (await keysIn(bucket, prefix)).map((o) => o.key).sort();
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`got ${JSON.stringify(actual)?.slice(0, 600)}, expected ${JSON.stringify(expected)?.slice(0, 600)}`);
  }
}
async function failsWith(work: Promise<unknown>, part: string) {
  const error = await work.then(() => null, (e) => e);
  if (!String(error).includes(part)) throw new Error(`expected a failure with "${part}", got ${error}`);
}
async function until(check: () => boolean, what: string) {
  for (const end = Date.now() + 60_000; !check(); ) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const idle = async () => {
  await until(() => transfers.activeCount() === 0, "transfers to end");
  // A move deletes its sources after its last copy ended.
  await new Promise((resolve) => setTimeout(resolve, 150));
};
const states = () => transfers.transfers().map((t) => `${t.name}: ${t.state().status}${t.state().error ? ` (${t.state().error})` : ""}`);
const allDone = async () => {
  await idle();
  equal(states().filter((s) => !s.endsWith(": done")), []);
};

const retryFailed = (name: string) =>
  transfers.retryTransfer(transfers.transfers().find((t) => t.name === name && t.state().status === "failed")!.id);

const input = {
  name: "Fake", provider: "custom" as const, endpoint: server, region: "us-east-1",
  accessKeyId: "TESTKEY", bucketFilter: null, secret: "test/secret+key",
};
let one = "";
let two = "";
let alias = "";
const at = (key: string, bucket = "alpha", connectionId = one) => ({ connectionId, bucket, key });
const odd = 'a b+c%25/é "q" \'s\' &amp; <x>.txt';

type Check = [string, () => Promise<void>];
const checks: Check[] = [
  ["saves connections and keeps the secret out of the file", async () => {
    one = (await connections.saveConnection(input)).id;
    alias = (await connections.saveConnection({ ...input, name: "Alias", endpoint: `${server}/` })).id;
    two = (await connections.saveConnection({ ...input, name: "Second", endpoint: server.replace("127.0.0.1", "localhost"), accessKeyId: "SECONDKEY", secret: "second/secret" })).id;
    const saved = await readFile(`${process.dataDir}/connections.json`, "utf8");
    equal([saved.includes("test/secret+key"), saved.includes("TESTKEY")], [false, true]);
    await connections.loadConnections();
    equal(connections.connections().map((c) => c.name), ["Fake", "Alias", "Second"]);
  }],
  ["keeps a secret with quotes, backslashes and $ intact", async () => {
    const secret = `a"b'c\\d$HOME \`x\` ;e`;
    const { id } = await connections.saveConnection({ ...input, secret });
    const { loadSecret } = await import("../../src/lib/keychain");
    equal(await loadSecret(id), secret);
    await connections.saveConnection({ ...input, name: "Renamed", secret: "" }, id);
    equal(await loadSecret(id), secret);
    await connections.removeConnection(id);
    equal(await loadSecret(id), null);
  }],
  ["moves a secret an older version saved, to where only the app can read it", async () => {
    const { deleteSecret, loadSecret, moveOldSecrets, saveSecret } = await import("../../src/lib/keychain");
    const security = async (...args: string[]) => process.run("/usr/bin/security", args);
    const old = (id: string) => ["-s", "com.anhld.pailful", "-a", id];
    // An earlier run that failed can have left them.
    for (const id of ["old-1", "old-2", "old-3"]) await deleteSecret(id);
    for (const id of ["old-1", "old-2", "old-3"]) equal((await security("add-generic-password", ...old(id), "-w", `${id} secret`)).code, 0);
    await saveSecret("old-3", "newer");
    await moveOldSecrets(["old-1", "old-3"]);
    equal(await Promise.all(["old-1", "old-2", "old-3", "none"].map(loadSecret)), ["old-1 secret", "old-2 secret", "newer", null]);
    for (const id of ["old-1", "old-2", "old-3"]) equal((await security("find-generic-password", ...old(id))).code, 44);
    // The new items don't trust the tool that every program can run.
    const items = (await security("dump-keychain", "-a")).stdout.split(/^keychain: /m).filter((item) => item.includes('"com.anhld.pailful.secret-key"'));
    equal([items.length >= 3, items.some((item) => item.includes("/usr/bin/security"))], [true, false]);
    for (const id of ["old-1", "old-2", "old-3"]) await deleteSecret(id);
    equal(await loadSecret("old-1"), null);
    // An app update can't change what the build before it saved; here another program stands in for that build.
    equal((await security("add-generic-password", "-s", "com.anhld.pailful.secret-key", "-a", "old-1", "-w", "before")).code, 0);
    await saveSecret("old-1", "after");
    equal(await loadSecret("old-1"), "after");
    await deleteSecret("old-1");
    equal(await loadSecret("old-1"), null);
  }],
  ["tests a connection and explains a wrong secret or key", async () => {
    const target = await connections.targetOf(one);
    equal(await connections.testConnection(target), 3);
    const wrong = await connections.testConnection({ ...target, secret: "no" }).catch((e) => e);
    equal(friendlyConnectionError(wrong, false).startsWith("Wrong Secret"), true);
    const unknown = await connections.testConnection({ ...target, accessKeyId: "nobody" }).catch((e) => e);
    equal(friendlyConnectionError(unknown, false), "Unknown Access Key ID for this provider.");
    const offline = await connections.testConnection({ ...target, endpoint: "http://127.0.0.1:1" }).catch((e) => e);
    equal(friendlyConnectionError(offline, false).startsWith("Couldn't reach"), true);
  }],
  ["lists 1,205 objects", async () => {
    await ask("many", { bucket: "alpha", prefix: "many/", count: 1205 });
    equal((await s3.listFolder(await connections.targetOf(one), "alpha", "many/")).files.length, 1205);
  }],
  ["uploads, downloads and removes awkward names", async () => {
    await mkdir(`${files}/up/sub`, { recursive: true });
    await writeFile(`${files}/up/a [1] {b,c}.txt`, "brackets");
    await writeFile(`${files}/up/sub/x"y\\z é.txt`, "nested");
    await writeFile(`${files}/up/empty`, "");
    transfers.enqueueUploads(at("in/"), await filesUnder([`${files}/up`]));
    await allDone();
    equal(await names("alpha", "in/"), ["in/up/a [1] {b,c}.txt", "in/up/empty", 'in/up/sub/x"y\\z é.txt'].sort());
    await transfers.enqueueDownloads(at("in/"), ["in/up/"], `${files}/down`);
    await allDone();
    equal(await readFile(`${files}/down/up/a [1] {b,c}.txt`, "utf8"), "brackets");
    equal(await readFile(`${files}/down/up/sub/x"y\\z é.txt`, "utf8"), "nested");
    const marked = async (path: string) => (await process.run("/usr/bin/xattr", ["-p", "com.apple.quarantine", path])).code === 0;
    equal([await marked(`${files}/down/up/a [1] {b,c}.txt`), await marked(`${files}/up/empty`)], [true, false]);
    equal((await readdir(`${files}/down/up`)).filter((n) => n.includes("pailful-part")), []);
    transfers.enqueueDelete(at("in/"), ["in/up/"]);
    await allDone();
    equal(await names("alpha", "in/"), []);
  }],
  ["moves 20 MB intact, by path and by picked bytes", async () => {
    const parts = [0, 1, 2].map(() => new Uint8Array(randomBytes(7_000_000)));
    const whole = new Uint8Array(await new Blob(parts).arrayBuffer());
    await ask("faults", []);
    transfers.enqueueUploads(at("big/"), [{ source: { file: new File([whole], "picked.bin") }, relativeKey: "picked.bin" }]);
    await allDone();
    equal((await keysIn("alpha", "big/picked"))[0]!.sha, sha(whole));
    transfers.enqueueDownload(at("big/picked.bin"), whole.length, `${files}/picked.bin`);
    await allDone();
    transfers.enqueueUploads(at("big/"), await filesUnder([`${files}/picked.bin`]).then(([f]) => [{ ...f!, relativeKey: "path.bin" }]));
    await allDone();
    equal((await keysIn("alpha", "big/path"))[0]!.sha, sha(whole));
  }],
  ["a failed part aborts the upload; retry completes it", async () => {
    await ask("faults", [{ method: "PUT", has: "partNumber", status: 403, code: "AccessDenied", times: 1 }]);
    transfers.clearFinished();
    transfers.enqueueUploads(at("big/"), [{ source: { file: new File([new Uint8Array(9_000_000)], "f") }, relativeKey: "retry.bin" }]);
    await idle();
    equal([transfers.transfers()[0]!.state().status, (await ask("log")).uploads, transfers.failedCount()], ["failed", 0, 1]);
    transfers.retryTransfer(transfers.transfers()[0]!.id);
    await allDone();
    equal([(await keysIn("alpha", "big/retry"))[0]!.size, transfers.failedCount()], [9_000_000, 0]);
  }],
  ["a large upload goes on after a dropped connection and a busy server", async () => {
    const whole = new Uint8Array(randomBytes(20_000_000));
    await ask("faults", [
      { method: "PUT", has: "partNumber", drop: true, times: 1 },
      { method: "PUT", has: "partNumber", status: 503, code: "SlowDown", times: 1 },
      { method: "POST", has: "uploadId", code: "InternalError", times: 1 },
    ]);
    transfers.clearFinished();
    transfers.enqueueUploads(at("big/"), [{ source: { file: new File([whole], "f") }, relativeKey: "bumpy.bin" }]);
    await allDone();
    equal([await ask("faults", []), (await keysIn("alpha", "big/bumpy"))[0]!.sha], [{}, sha(whole)]);
  }],
  ["a file over 100 MB goes in parts, and stops if it changes meanwhile", async () => {
    const path = `${files}/large.bin`;
    const send = (relativeKey: string) => transfers.enqueueUploads(at("big/"), [{ source: { path }, relativeKey }]);
    transfers.clearFinished();
    await ask("faults", [{ method: "PUT", has: "partNumber", drop: true, times: 1 }]);
    send("large.bin");
    await allDone();
    const [sent] = await keysIn("alpha", "big/large");
    equal([sent!.size, sent!.sha], [105_000_000, (await readFile(`${files}/large.sha`, "utf8")).trim()]);
    await ask("faults", [{ method: "PUT", has: "partNumber", delay: 700, times: 1 }]);
    send("changed.bin");
    await new Promise((resolve) => setTimeout(resolve, 500));
    await writeFile(path, "short now");
    await idle();
    equal([states()[0], await names("alpha", "big/changed"), (await ask("log")).uploads], ["changed.bin: failed (The file changed during the upload.)", [], 0]);
    transfers.clearFinished();
  }],
  ["cancel stops a slow download and leaves no file", async () => {
    await ask("faults", [{ method: "GET", key: "big/path.bin", slow: 100 }]);
    transfers.enqueueDownload(at("big/path.bin"), 21_000_000, `${files}/cancelled.bin`);
    const [transfer] = transfers.transfers();
    await until(() => transfer!.state().loaded > 0, "progress");
    transfers.cancelTransfer(transfer!.id);
    await idle();
    equal(transfer!.state().status, "cancelled");
    equal((await readdir(files)).filter((n) => n.includes("cancelled") || n.includes("part")), []);
    await ask("faults", []);
    transfers.retryTransfer(transfer!.id);
    await allDone();
    equal(sha(await readFile(`${files}/cancelled.bin`)), (await keysIn("alpha", "big/path"))[0]!.sha);
  }],
  ["a failed download keeps the file it would replace", async () => {
    await writeFile(`${files}/keep.txt`, "mine");
    transfers.enqueueDownload(at("missing.txt"), 1, `${files}/keep.txt`);
    await idle();
    equal([transfers.transfers()[0]!.state().status, await readFile(`${files}/keep.txt`, "utf8")], ["failed", "mine"]);
    transfers.clearFinished();
  }],
  ["names that differ only by case don't replace each other", async () => {
    await ask("seed", [{ bucket: "beta", key: "c/A.txt", text: "upper" }, { bucket: "beta", key: "c/a.txt", text: "lower" }]);
    await transfers.enqueueDownloads(at("c/", "beta"), ["c/A.txt", "c/a.txt"], `${files}/case`);
    await idle();
    equal(transfers.transfers().map((t) => t.state().status).sort(), ["done", "failed"]);
    transfers.clearFinished();
  }],
  ["a transfer does not follow a connection edited to other storage", async () => {
    const { id } = await connections.saveConnection({ ...input, name: "Edited" });
    await ask("seed", [{ bucket: "alpha", key: "safe.txt", text: "x" }]);
    await ask("faults", [{ method: "POST", status: 403, code: "AccessDenied", times: 1 }]);
    transfers.clearFinished();
    transfers.enqueueDelete(at("", "alpha", id), ["safe.txt"]);
    await idle();
    await connections.saveConnection({ ...input, name: "Edited", endpoint: server.replace("127.0.0.1", "localhost") }, id);
    transfers.retryTransfer(transfers.transfers()[0]!.id);
    await idle();
    equal([transfers.transfers()[0]!.state().status, await names("alpha", "safe")], ["failed", ["safe.txt"]]);
    await connections.removeConnection(id);
    transfers.clearFinished();
  }],
  ["a cancelled move queues nothing, and same-named uploads are refused", async () => {
    transfers.clearFinished();
    const cancel = new AbortController();
    const work = transfers.enqueueCopies(at("z0/"), ["z0/f/"], at("out4/", "beta"), true, cancel.signal).then(() => "queued", () => "stopped");
    cancel.abort();
    equal([await work, transfers.transfers().length], ["stopped", 0]);
    const source = { path: `${files}/keep.txt` };
    await failsWith((async () => transfers.enqueueUploads(at("d/"), [{ source, relativeKey: "n" }, { source, relativeKey: "n" }]))(), "named");
  }],
  ["a folder too full to read says so", () => failsWith(filesUnder([`${files}/full`]), "more than 10,000 items")],
  ["damaged connections are reported and never overwritten", async () => {
    const path = `${process.dataDir}/connections.json`;
    const good = await readFile(path, "utf8");
    await writeFile(path, "[{");
    await failsWith(connections.loadConnections(), "");
    await failsWith(connections.saveConnection({ ...input, name: "New" }), "erase");
    equal(await readFile(path, "utf8"), "[{");
    await writeFile(path, good);
    await connections.loadConnections();
  }],
  ["edits headers and metadata", async () => {
    const target = await connections.targetOf(one);
    await ask("seed", [{ bucket: "alpha", key: "meta.txt", text: "x", meta: { "x-amz-storage-class": "STANDARD_IA", expires: "Thu, 01 Jan 2032 00:00:00 GMT" } }]);
    const before = await s3.headObject(target, "alpha", "meta.txt");
    await s3.updateMetadata(target, "alpha", "meta.txt", { ...before, contentType: "text/html", metadata: { Team: "blue" } });
    const after = await s3.headObject(target, "alpha", "meta.txt");
    equal([after.contentType, after.metadata, after.storageClass, after.expires], ["text/html", { team: "blue" }, "STANDARD_IA", before.expires]);
  }],
];

const moves: Check[] = [
  ["renames, copies and deletes awkward keys, keeping headers and storage class", async () => {
    const meta = { "content-type": "text/plain", "cache-control": "max-age=5", "x-amz-meta-owner": "me", "x-amz-storage-class": "STANDARD_IA" };
    await ask("seed", [{ bucket: "alpha", key: odd, text: "odd", meta }, { bucket: "alpha", key: "taken.txt", text: "keep" }]);
    await transfers.renameItem(at(odd), `r/${odd}`);
    equal((await keysIn("alpha", "r/")).map((o) => [o.key, o.meta]), [[`r/${odd}`, meta]]);
    equal(await names("alpha", odd), []);
    await failsWith(transfers.renameItem(at(`r/${odd}`), "taken.txt"), "already exists");
    await transfers.enqueueCopies(at("r/"), [`r/${odd}`], at("x/", "beta"), false);
    await transfers.enqueueCopies(at("r/"), [`r/${odd}`], at("y/", "beta", two), false);
    await allDone();
    const { ["x-amz-storage-class"]: _, ...plain } = meta;
    const name = odd.split("/").pop()!;
    equal((await keysIn("beta", "x/")).map((o) => [o.key, o.meta]), [[`x/${name}`, meta]]);
    equal((await keysIn("beta", "y/")).map((o) => [o.key, o.meta]), [[`y/${name}`, plain]]);
    await ask("seed", [{ bucket: "alpha", key: "e/a&amp;b", text: "1" }, { bucket: "alpha", key: "e/a&b", text: "2" }, { bucket: "alpha", key: "e/x</Key></Object><Object><Key>taken.txt", text: "3" }]);
    transfers.enqueueDelete(at(""), ["e/a&amp;b", "e/x</Key></Object><Object><Key>taken.txt"]);
    await allDone();
    equal([await names("alpha", "e/"), await names("alpha", "taken")], [["e/a&b"], ["taken.txt"]]);
  }],
  ["renames a folder, and refuses a taken or inner name", async () => {
    await ask("seed", [{ bucket: "alpha", key: "old/" }, { bucket: "alpha", key: "old/1.txt", text: "1" }, { bucket: "alpha", key: "old/s/2.txt", text: "2" }]);
    await failsWith(transfers.renameItem(at("old/"), "r/"), "already exists");
    await failsWith(transfers.renameItem(at("old/"), "old/in/"), "itself");
    await transfers.renameItem(at("old/"), "new/");
    equal([await names("alpha", "old/"), await names("alpha", "new/")], [[], ["new/", "new/1.txt", "new/s/2.txt"]]);
  }],
  ["moves a folder with an empty folder inside, within and across connections", async () => {
    await ask("seed", ["m/", "m/empty/", "m/1.txt"].map((key) => ({ bucket: "alpha", key, text: key.endsWith("/") ? "" : "1" })));
    await transfers.enqueueCopies(at(""), ["m/"], at("to/", "beta"), true);
    await allDone();
    equal([await names("alpha", "m/"), await names("beta", "to/")], [[], ["to/m/", "to/m/1.txt", "to/m/empty/"]]);
    await transfers.enqueueCopies(at("to/", "beta"), ["to/m/"], at("back/", "alpha", two), true);
    await allDone();
    equal([await names("beta", "to/"), await names("alpha", "back/")], [[], ["back/m/", "back/m/1.txt", "back/m/empty/"]]);
  }],
  ["a move keeps a file whose size the server doesn't tell", async () => {
    await ask("seed", [{ bucket: "alpha", key: "nosize/a", text: "precious" }]);
    transfers.clearFinished();
    await ask("faults", [{ method: "HEAD", key: "nosize/a", noSize: true }]);
    await failsWith(transfers.enqueueCopies(at("nosize/"), ["nosize/a"], at("nosize2/", "beta", two), true), "how large");
    // A folder's files are listed with their sizes, so only the copy itself finds out.
    await transfers.enqueueCopies(at(""), ["nosize/"], at("nosize2/", "beta", two), true);
    await idle();
    await ask("faults", []);
    equal([states()[0]!.includes("how large"), await names("alpha", "nosize/"), await names("beta", "nosize2/")], [true, ["nosize/a"], []]);
    transfers.clearFinished();
  }],
  ["a move onto itself through another address keeps the file", async () => {
    transfers.clearFinished();
    // Several, as a server's dates are in seconds and the copy may fall into the next.
    const keys = [1, 2, 3, 4].map((n) => `self/${n}`);
    await ask("seed", keys.map((key) => ({ bucket: "alpha", key, text: "precious" })));
    await transfers.enqueueCopies(at("self/"), keys, at("self/", "alpha", two), true);
    await idle();
    equal([await names("alpha", "self/"), transfers.failedCount()], [keys, 4]);
    transfers.clearFinished();
  }],
  ["a move keeps what failed, what is new and what changed", async () => {
    await ask("seed", ["k/f/1", "k/f/2", "k/g", "k/h"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "PUT", key: "out/f/2", status: 403, code: "AccessDenied", times: 1 }, { method: "PUT", key: "out/g", delay: 700, times: 1 }]);
    transfers.clearFinished();
    await transfers.enqueueCopies(at("k/"), ["k/f/", "k/g", "k/h"], at("out/", "beta"), true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await ask("seed", [{ bucket: "alpha", key: "k/g", text: "edited" }]);
    await idle();
    equal(await names("alpha", "k/"), ["k/f/1", "k/f/2", "k/g"]);
    await ask("seed", [{ bucket: "alpha", key: "k/f/new", text: "x" }]);
    retryFailed("f/2");
    await idle();
    equal(await names("alpha", "k/"), ["k/f/new", "k/g"]);
    // The edited file says it was kept, and a retry moves what it is now.
    retryFailed("g");
    await allDone();
    equal([await names("alpha", "k/"), (await keysIn("beta", "out/g"))[0]!.size], [["k/f/new"], 6]);
  }],
  ["a move that cannot delete its originals fails, and a retry only deletes", async () => {
    await ask("seed", ["y/f/1", "y/f/2", "y/f/3"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "POST", has: "delete", status: 403, code: "AccessDenied", times: 1 }]);
    transfers.clearFinished();
    await transfers.enqueueCopies(at("y/"), ["y/f/"], at("out5/", "beta"), true);
    await until(() => transfers.failedCount() === 1, "the move to fail");
    equal(states().filter((s) => s.includes("the original was kept") && s.includes("AccessDenied")).length, 1);
    equal(await names("alpha", "y/"), ["y/f/1", "y/f/2", "y/f/3"]);
    // Some originals can be gone already, and copying again would fail here.
    await s3.deleteObjects(await connections.targetOf(one), "alpha", ["y/f/1"]);
    await ask("faults", [{ method: "PUT", status: 403, code: "AccessDenied" }]);
    retryFailed("f/1");
    await allDone();
    await ask("faults", []);
    equal([await names("alpha", "y/"), await names("beta", "out5/")], [[], ["out5/f/1", "out5/f/2", "out5/f/3"]]);
  }],
  ["two moves to one name: the second waits, and nothing is lost", async () => {
    await ask("seed", [{ bucket: "alpha", key: "s1/data.csv", text: "first" }, { bucket: "alpha", key: "s2/data.csv", text: "other" }]);
    await ask("faults", [{ method: "PUT", key: "arc/data.csv", delay: 600, times: 1 }]);
    await writeFile(`${files}/keep.txt`, "mine");
    transfers.clearFinished();
    await transfers.enqueueCopies(at("s1/"), ["s1/data.csv"], at("arc/", "beta"), true);
    await failsWith(transfers.enqueueCopies(at("s2/"), ["s2/data.csv"], at("arc/", "beta"), true), '"data.csv" is still being');
    // The same storage through another connection.
    await failsWith(transfers.enqueueCopies(at("s2/"), ["s2/data.csv"], at("arc/", "beta", alias), true), "still being");
    await failsWith(commands.mayReplace(at("arc/", "beta"), ["data.csv"]), "still being");
    await failsWith((async () => transfers.enqueueUploads(at("arc/", "beta"), [{ source: { path: `${files}/keep.txt` }, relativeKey: "data.csv" }]))(), "still being");
    // Neighbors are free.
    await transfers.enqueueCopies(at("s2/"), ["s2/data.csv"], at("arc/2/", "beta"), false);
    await allDone();
    equal((await keysIn("beta", "arc/data")).map((o) => o.sha), [sha(new TextEncoder().encode("first"))]);
    equal([await names("alpha", "s1/"), await names("alpha", "s2/")], [[], ["s2/data.csv"]]);
    await transfers.enqueueCopies(at("s2/"), ["s2/data.csv"], at("arc/", "beta"), true);
    await allDone();
  }],
  ["a delete and a move never touch the same folder at once", async () => {
    await ask("seed", ["t/d/1", "t/in/1", "t/in/2"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "POST", has: "delete", delay: 600, times: 1 }]);
    transfers.clearFinished();
    transfers.enqueueDelete(at("t/"), ["t/d/"]);
    await failsWith(transfers.enqueueCopies(at("t/in/"), ["t/in/1"], at("t/d/"), true), "still being");
    await allDone();
    equal(await names("alpha", "t/"), ["t/in/1", "t/in/2"]);
    await ask("faults", [{ method: "PUT", key: "t2/in/2", delay: 600, times: 1 }]);
    await transfers.enqueueCopies(at("t/"), ["t/in/"], at("t2/"), true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    // One copy is done by now, but the move still needs it, and its sources.
    await failsWith((async () => transfers.enqueueDelete(at(""), ["t/"]))(), "still being");
    await failsWith((async () => transfers.enqueueDelete(at("t2/in/"), ["t2/in/1"]))(), "still being");
    await allDone();
    equal([await names("alpha", "t/"), await names("alpha", "t2/")], [[], ["t2/in/1", "t2/in/2"]]);
  }],
  ["renames in the list: once at a time, never unasked, and nothing hidden stays selected", async () => {
    const lastToast = () => toasts().at(-1)?.text ?? "";
    await ask("seed", ["n/f/1", "n/ spaced ", "n/a.txt", "n/b.txt"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    browser.openBucket(one, "alpha", "n/");
    const shows = (key: string) => browser.rows().some((row) => row.key === key);
    await until(() => shows("n/a.txt"), "the folder");

    await commands.rename("n/ spaced ", " spaced ");
    equal(await names("alpha", "n/ "), ["n/ spaced "]);

    await ask("faults", [{ method: "PUT", key: "n/g/1", delay: 600, times: 1 }]);
    const first = commands.rename("n/f/", "g");
    await commands.rename("n/f/", "h");
    equal(lastToast().includes("still being"), true);
    await failsWith(transfers.enqueueCopies(at("n/"), ["n/a.txt"], at("n/g/"), true), "still being");
    await first;
    equal([await names("alpha", "n/g/"), await names("alpha", "n/f/"), await names("alpha", "n/h/")], [["n/g/1"], [], []]);

    browser.selectOnly("n/a.txt");
    await commands.rename("n/a.txt", "c.txt");
    await until(() => shows("n/c.txt"), "the new name");
    equal([...browser.selection()], ["n/c.txt"]);
    await commands.rename("n/c.txt", "g/c.txt");
    await until(() => !shows("n/c.txt"), "the item to go");
    equal([...browser.selection()], []);

    browser.setFilter("b.t");
    browser.selectOnly("n/b.txt");
    await commands.rename("n/b.txt", "z.md");
    await until(() => !shows("n/b.txt"), "the item to go");
    equal([...browser.selection()], []);
    browser.openConnection(null);
  }],
  ["a retried move keeps sources whose earlier copy is gone", async () => {
    await ask("seed", ["q/f/1", "q/f/2"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "PUT", key: "out3/f/2", status: 403, code: "AccessDenied", times: 1 }]);
    transfers.clearFinished();
    await transfers.enqueueCopies(at("q/"), ["q/f/"], at("out3/", "beta"), true);
    await idle();
    await s3.deleteObjects(await connections.targetOf(one), "beta", ["out3/f/1"]);
    transfers.retryTransfer(transfers.transfers().find((t) => t.state().status === "failed")!.id);
    await idle();
    equal(await names("alpha", "q/"), ["q/f/1", "q/f/2"]);
    retryFailed("f/1");
    await allDone();
    equal([await names("alpha", "q/"), await names("beta", "out3/")], [[], ["out3/f/1", "out3/f/2"]]);
  }],
  ["a folder rename keeps a file that changed meanwhile", async () => {
    await ask("seed", ["v/1", "v/2"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "PUT", key: "w/2", delay: 600, times: 1 }]);
    const work = transfers.renameItem(at("v/"), "w/").then(() => null, (e) => e);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await ask("seed", [{ bucket: "alpha", key: "v/1", text: "newer" }]);
    equal(String(await work).includes("changed"), true);
    equal(await names("alpha", "v/"), ["v/1", "v/2"]);
    transfers.clearFinished();
  }],
  ["a rename is quiet, passes long uploads, and one that fails can be finished", async () => {
    transfers.clearFinished();
    await ask("seed", ["ren/a", "ren/f/1", "ren/f/2"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [1, 2, 3, 4].map((n) => ({ method: "PUT", key: `busy/${n}`, delay: 1200, times: 1 })));
    transfers.enqueueUploads(at("busy/"), [1, 2, 3, 4].map((n) => ({ source: { file: new File(["x"], "f") }, relativeKey: String(n) })));
    await transfers.renameItem(at("ren/a"), "ren/b");
    equal([transfers.activeCount(), transfers.transfers().length, await names("alpha", "ren/")], [4, 4, ["ren/b", "ren/f/1", "ren/f/2"]]);
    await allDone();
    transfers.clearFinished();
    await ask("faults", [{ method: "PUT", key: "ren/g/2", status: 403, code: "AccessDenied", times: 1 }]);
    await failsWith(transfers.renameItem(at("ren/f/"), "ren/g/"), "AccessDenied");
    equal([states().filter((s) => s.includes("failed")).length, await names("alpha", "ren/f")], [1, ["ren/f/1", "ren/f/2"]]);
    retryFailed("2");
    await allDone();
    equal(await names("alpha", "ren/"), ["ren/b", "ren/g/1", "ren/g/2"]);
    transfers.clearFinished();
  }],
  ["removing a failed copy keeps its folder", async () => {
    await ask("seed", ["z/f/1", "z/f/2"].map((key) => ({ bucket: "alpha", key, text: "x" })));
    await ask("faults", [{ method: "PUT", key: "out2/f/1", status: 403, code: "AccessDenied", times: 1 }, { method: "PUT", key: "out2/f/2", delay: 600, times: 1 }]);
    transfers.clearFinished();
    await transfers.enqueueCopies(at("z/"), ["z/f/"], at("out2/", "beta"), true);
    await until(() => transfers.failedCount() === 1, "a failure");
    transfers.removeTransfer(transfers.transfers().find((t) => t.state().status === "failed")!.id);
    await idle();
    equal(await names("alpha", "z/"), ["z/f/1", "z/f/2"]);
  }],
  ["reads a preview and a browser link", async () => {
    const target = await connections.targetOf(one);
    const { bytes, complete } = await s3.readStart(target, "alpha", "taken.txt", 4, 2);
    equal([new TextDecoder().decode(bytes), complete], ["ke", false]);
    equal(await (await fetch(s3.presignedUrl(target, "alpha", `r/${odd}`))).text(), "odd");
    await ask("seed", [{ bucket: "alpha", key: "page.pdf", text: "<html>", meta: { "content-type": "text/html" } }]);
    equal((await fetch(s3.presignedUrl(target, "alpha", "page.pdf", "application/pdf"))).headers.get("content-type"), "application/pdf");
  }],
  ["uploads say what the file is, by path, in parts and by picked bytes", async () => {
    transfers.clearFinished();
    await writeFile(`${files}/typed`, "x");
    const path = { path: `${files}/typed` };
    transfers.enqueueUploads(at("typed/"), [
      { source: path, relativeKey: "a.HTML" },
      { source: path, relativeKey: "none" },
      { source: { file: new File(["x"], "f") }, relativeKey: "b.png" },
      { source: { file: new File([new Uint8Array(9_000_000)], "f") }, relativeKey: "c.mp4" },
    ]);
    await allDone();
    const types = (await keysIn("alpha", "typed/")).map((o) => `${o.key} ${o.meta["content-type"] ?? "-"}`);
    equal(types.sort(), ["typed/a.HTML text/html", "typed/b.png image/png", "typed/c.mp4 video/mp4", "typed/none -"]);
  }],
  ["more files than a call takes arguments all get their turn", async () => {
    transfers.clearFinished();
    // Missing files end at once, without a request.
    const items = Array.from({ length: 70_000 }, (_, n) => ({ source: { path: `${files}/none` }, relativeKey: String(n) }));
    transfers.enqueueUploads(at("many/"), items);
    await until(() => transfers.failedCount() === 70_000, "every row to end");
    transfers.clearFinished();
  }],
];

const network: Check[] = [
  ["a dropped connection or a busy server does not fail a listing, a copy, a delete or a small file", async () => {
    const target = await connections.targetOf(one);
    const bump = (method: string, more = {}) => [{ method, drop: true, times: 1, ...more }, { method, status: 503, code: "SlowDown", times: 1, ...more }];
    await ask("seed", [{ bucket: "alpha", key: "bump/1", text: "x" }]);
    await writeFile(`${files}/small.txt`, "small");
    await ask("faults", bump("GET", { has: "prefix" }));
    equal((await s3.listFolder(target, "alpha", "bump/")).files.length, 1);
    await ask("faults", [...bump("PUT"), { method: "POST", drop: true, times: 1 }]);
    await transfers.enqueueCopies(at("bump/"), ["bump/1"], at("bump2/"), true);
    transfers.enqueueUploads(at("bump3/"), [{ source: { path: `${files}/small.txt` }, relativeKey: "small.txt" }]);
    await allDone();
    await ask("faults", bump("GET", { key: "bump3/small.txt" }));
    transfers.enqueueDownload(at("bump3/small.txt"), 5, `${files}/small-back.txt`);
    await allDone();
    equal([await names("alpha", "bump"), await readFile(`${files}/small-back.txt`, "utf8")], [["bump2/1", "bump3/small.txt"], "small"]);
  }],
  ["a finished upload is done although the answer got lost, but not when an old file is there", async () => {
    const send = (relativeKey: string) => transfers.enqueueUploads(at("lost/"), [{ source: { file: new File([new Uint8Array(9_000_000)], "f") }, relativeKey }]);
    transfers.clearFinished();
    await ask("faults", [{ method: "POST", has: "uploadId", lost: true, times: 1 }]);
    send("a.bin");
    await allDone();
    equal((await keysIn("alpha", "lost/a"))[0]!.size, 9_000_000);
    // The same size, but not what was sent.
    await ask("faults", [{ method: "POST", has: "uploadId", status: 404, code: "NoSuchUpload", times: 1 }]);
    send("a.bin");
    await idle();
    equal(states()[0], "a.bin: failed (NoSuchUpload: NoSuchUpload (fake))");
    transfers.clearFinished();
  }],
  ["a redirect does not end up as the file", async () => {
    await ask("seed", [{ bucket: "alpha", key: "moved.txt", text: "real" }]);
    await writeFile(`${files}/moved.txt`, "mine");
    await ask("faults", [{ method: "GET", key: "moved.txt", status: 302, code: "Moved", times: 1 }]);
    transfers.clearFinished();
    transfers.enqueueDownload(at("moved.txt"), 4, `${files}/moved.txt`);
    await idle();
    equal([transfers.transfers()[0]!.state().status, await readFile(`${files}/moved.txt`, "utf8")], ["failed", "mine"]);
    transfers.clearFinished();
  }],
  ["a cut download goes on from where it stopped, and starts over when the file changed", async () => {
    const body = new Uint8Array(3_000_000).map((_, n) => n % 251);
    const seed = (key: string, text?: string) => ask("seed", [{ bucket: "alpha", key, ...(text ? { text } : { base64: Buffer.from(body).toString("base64") }) }]);
    const reads = async (key: string) => ((await ask("log")).served as string[]).filter((line) => line.startsWith(`GET ${key} `)).map((line) => Number(line.split(" ")[2]));
    const cut = (key: string) => ({ method: "GET", key, cut: 500_000, times: 1 });
    transfers.clearFinished();
    await Promise.all([seed("cut/1"), seed("cut/2")]);
    // The error between the cuts must not end up in the file.
    await ask("faults", [cut("cut/1"), { method: "GET", key: "cut/1", status: 503, code: "SlowDown", times: 1 }, cut("cut/1"), cut("cut/2")]);
    transfers.enqueueDownload(at("cut/1"), body.length, `${files}/cut-1`);
    transfers.enqueueDownload(at("cut/2"), body.length, `${files}/cut-2`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await seed("cut/2", "new");
    await allDone();
    equal(sha(await readFile(`${files}/cut-1`)), sha(body));
    equal(await readFile(`${files}/cut-2`, "utf8"), "new");
    equal(await reads("cut/1"), [0, 500_000, 1_000_000]);
  }],
];

const huge: Check[] = [
  ["uploads a file above 5 GiB in parts", async () => {
    const path = `${files}/../huge.bin`;
    // Parts of a file on disk go through curl: one lost connection must not end the upload.
    await ask("faults", [{ method: "PUT", has: "partNumber", drop: true, times: 1 }]);
    transfers.enqueueUploads(at("huge/"), [{ source: { path }, relativeKey: "huge.bin" }]);
    const [transfer] = transfers.transfers();
    for (let i = 0; i < 4 && transfer!.state().status !== "done" && transfer!.state().status !== "failed"; i++) await idle().catch(() => {});
    await allDone();
    equal((await keysIn("alpha", "huge/"))[0]!.size, 5 * 1024 ** 3 + 12345);
    equal((await readdir(`${process.dataDir}/transfers`)).length, 0);
  }],
];

async function runAll() {
  await ask("reset");
  const [connect, ...main] = checks;
  for (const [name, check] of [connect!, ...{ main, moves, network, huge }[suite]]) {
    const start = Date.now();
    const result = await check().then(() => "ok  ", (error) => `FAIL`.concat(` [${error instanceof Error ? error.message : error}] ${states().filter((s) => !s.endsWith("done")).slice(0, 4).join("; ")}`));
    lines.update((list) => [...list, `${result} ${name} (${Date.now() - start} ms)`]);
    if (result.startsWith("FAIL")) await ask("faults", []);
  }
  for (const c of connections.connections()) await connections.removeConnection(c.id);
  // On top, because the test sees only what fits in the window.
  lines.update((list) => ["finished", ...list.filter((line) => line.startsWith("FAIL")), ...list.filter((line) => !line.startsWith("FAIL"))]);
}

mount(() => {
  void runAll();
  return (
    <View class="flex-1 p-4">
      <Each of={lines()}>{(line) => <Text class="text-xs">{line()}</Text>}</Each>
    </View>
  );
});
