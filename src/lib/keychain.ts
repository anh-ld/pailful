import process from "process";
import { Keychain } from "pailful-keychain";

const SERVICE = "com.anhld.pailful.secret-key";
// Up to 0.1.3 secrets were saved here with the `security` tool, which lets every program read them through it.
const OLD_SERVICE = "com.anhld.pailful";
const SECURITY = "/usr/bin/security";
const NOT_FOUND = 44;

let last: Promise<unknown> = Promise.resolve();
/** One at a time: moving an old secret must not undo a save. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  last = mine;
  return mine;
}

async function explained<T>(work: Promise<T>, message: string): Promise<T> {
  try {
    return await work;
  } catch {
    throw new Error(message);
  }
}
const read = (connectionId: string) => explained(Keychain.get(SERVICE, connectionId), "The Keychain didn't allow access to the secret key.");

async function write(connectionId: string, secret: string) {
  const set = () => explained(Keychain.set(SERVICE, connectionId, secret), "The Keychain refused to save the secret key.");
  if (await set()) return;
  await remove(SERVICE, connectionId);
  if (!(await set())) throw new Error("The Keychain refused to save the secret key.");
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
