import process from "process";

const SERVICE = "com.anhld.pailful.secret-key";
// Up to 0.1.3 secrets were saved here with the `security` tool, which lets every program read them through it.
const OLD_SERVICE = "com.anhld.pailful";
const SECURITY = "/usr/bin/security";
const NOT_FOUND = 44;
// Built from helper/keychain.c. Only it can read the items it makes, and it gives them only to the app that saved them.
const SHIPPED = "asset:/helper/bin/pailful-keychain";
// nsh finds no shipped program in development: there it must be on the PATH, as test/env.sh puts it.
const helper = process.run(SHIPPED).then(
  () => SHIPPED,
  (error: { code?: string }) => (error.code === "ENOENT" ? "pailful-keychain" : SHIPPED),
);
const SAVE_AGAIN = 10;

let last: Promise<unknown> = Promise.resolve();
/** One at a time: moving an old secret must not undo a save. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  last = mine;
  return mine;
}

async function read(connectionId: string): Promise<string | null> {
  // The user may have to answer a question first.
  const { code, stdout } = await process.run(await helper, ["get", connectionId], { timeoutMs: 120_000 });
  if (code === NOT_FOUND) return null;
  if (code !== 0 && code !== SAVE_AGAIN) throw new Error("The Keychain didn't allow access to the secret key.");
  // Another version of the app saved it, and the user let this one read it. Saved again, it is this one's.
  if (code === SAVE_AGAIN) await write(connectionId, stdout);
  return stdout;
}

async function write(connectionId: string, secret: string) {
  // The helper only adds, as macOS doesn't let it change what an earlier build of it saved.
  await remove(SERVICE, connectionId);
  const command = await helper;
  const code = await new Promise<number | null>((resolve) => {
    // On stdin, as every program can see the arguments.
    const saving = process.spawn(command, ["set", connectionId], { stdin: "pipe", timeoutMs: 30_000 });
    saving.on("exit", (result) => resolve(result.code ?? null));
    saving.write(secret);
    saving.end();
  });
  if (code !== 0) throw new Error("The Keychain refused to save the secret key.");
}

/** With `security`: macOS doesn't let the app delete what an earlier build of it saved. */
async function remove(service: string, connectionId: string) {
  const { code } = await process.run(SECURITY, ["delete-generic-password", "-s", service, "-a", connectionId]);
  if (code !== 0 && code !== NOT_FOUND) throw new Error("The Keychain refused to delete the secret key.");
}

/** Moves a secret an older version saved. The old one goes only once the new one can be read. */
async function moveOld(connectionId: string) {
  const args = ["find-generic-password", "-s", OLD_SERVICE, "-a", connectionId, "-w"];
  const { code, stdout } = await process.run(SECURITY, args, { timeoutMs: 120_000 });
  if (code === NOT_FOUND) return;
  if (code !== 0) throw new Error("The Keychain didn't allow access to the secret key.");
  if ((await read(connectionId)) === null) {
    const secret = stdout.replace(/\n$/, "");
    await write(connectionId, secret);
    if ((await read(connectionId)) !== secret) throw new Error("The Keychain refused to save the secret key.");
  }
  await remove(OLD_SERVICE, connectionId);
}

/** Moves what older versions saved. One that can't be moved now stays, for its next use or the next launch. */
export async function moveOldSecrets(connectionIds: string[]) {
  for (const id of connectionIds) await inTurn(() => moveOld(id)).catch(() => {});
}

/** One item per connection. */
export const saveSecret = (connectionId: string, secret: string) =>
  inTurn(async () => {
    await write(connectionId, secret);
    // If this fails, the next launch tries again.
    await remove(OLD_SERVICE, connectionId).catch(() => {});
  });

/** The saved secret, or null when there is none. */
export const loadSecret = (connectionId: string): Promise<string | null> =>
  inTurn(async () => {
    const secret = await read(connectionId);
    if (secret !== null) return secret;
    await moveOld(connectionId);
    return read(connectionId);
  });

export const deleteSecret = (connectionId: string) =>
  inTurn(async () => {
    await remove(OLD_SERVICE, connectionId);
    await remove(SERVICE, connectionId);
  });
