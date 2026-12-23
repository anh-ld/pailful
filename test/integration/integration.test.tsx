import { expect, open, test } from "nsh/test";

// The checks run inside the app (see App.tsx): files, processes and the stores live there.
test("Pailful against the fake S3 server", async () => {
  const app = await open("./App.tsx", { network: "live" });
  await app.waitFor("finished", { timeout: 240_000 });
  const results = app.texts();
  for (const line of results) console.log(line);
  expect(results.filter((line) => line.startsWith("FAIL"))).toEqual([]);
  // The default of 30 s is too short for slow machines.
}, 250_000);
