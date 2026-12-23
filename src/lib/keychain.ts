import process from "process";

const SECURITY = "/usr/bin/security";
const SERVICE = "com.anhld.pailful";
const NOT_FOUND = 44;

const hex = (text: string) =>
  Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Runs one `security` command from stdin, so the secret never shows in the process list. */
function interactive(line: string) {
  return new Promise<void>((resolve, reject) => {
    const child = process.spawn(SECURITY, ["-i"], { stdin: "pipe", timeoutMs: 60_000 });
    child.on("exit", ({ code }) =>
      // stderr is left out on purpose: `security` can echo the line it was given.
      code === 0 ? resolve() : reject(new Error("The Keychain refused to save the secret key.")),
    );
    child.write(`${line}\n`);
    child.end();
  });
}

/** One item per connection. Hex keeps every character of a secret out of `security`'s own quoting. */
export const saveSecret = (connectionId: string, secret: string) =>
  interactive(`add-generic-password -U -s ${SERVICE} -a ${connectionId} -l Pailful -X ${hex(secret)}`);

/** The saved secret, or null when there is none. */
export async function loadSecret(connectionId: string): Promise<string | null> {
  const args = ["find-generic-password", "-s", SERVICE, "-a", connectionId, "-w"];
  const { code, stdout } = await process.run(SECURITY, args, { timeoutMs: 120_000 });
  if (code === NOT_FOUND) return null;
  if (code !== 0) throw new Error("The Keychain didn't allow access to the secret key.");
  return stdout.replace(/\n$/, "");
}

export async function deleteSecret(connectionId: string) {
  const { code } = await process.run(SECURITY, ["delete-generic-password", "-s", SERVICE, "-a", connectionId]);
  if (code !== 0 && code !== NOT_FOUND) throw new Error("The Keychain refused to delete the secret key.");
}
