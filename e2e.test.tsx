import { expect, open, test, type App } from "nsh/test";

// Drives the real macOS app against the fake server. Run it with test/run.sh, which isolates the home and keychain.
const root = import.meta.url.replace(/^file:\/\/|\/[^/]*$/g, "");
const files = `${root}/.e2e/files`;

const picture = (app: App, name: string, window = "main") => app.window(window).screenshot(`${root}/.e2e/shots/${name}.png`);

/** Each flow has a server of its own, so run.sh can run them side by side. */
async function start(colorScheme: "light" | "dark" = "light") {
  const app = await open("./App.tsx", { network: "live", width: 1120, height: 720, colorScheme });
  await app.waitFor("Welcome to Pailful");
  return app;
}

async function fillConnection(app: App, port: number, name = "Local", secret = "test/secret+key") {
  await app.press("label:New connection");
  await app.type("label:Name", name);
  await choose(app, "label:Provider", "S3-Compatible");
  await app.waitFor("Endpoint");
  await app.type("label:Endpoint", `http://127.0.0.1:${port}`);
  await app.type("label:Access Key ID", "TESTKEY");
  await app.type("label:Secret Access Key", secret);
}

async function startInAlpha(port: number, colorScheme?: "light" | "dark") {
  const app = await start(colorScheme);
  await fillConnection(app, port);
  await app.press("text:Add");
  await app.waitFor("3 buckets");
  await app.press("text:alpha >> nth=0");
  await app.waitFor("readme.txt");
  return app;
}

/**
 * Chooses from a system menu, opening it again when it is gone: macOS closes an app's menu when another
 * app opens one, as the suites beside this one do. The random wait keeps them from colliding again.
 */
async function choose(app: App, opener: string, item: string, press = app.press.bind(app)) {
  for (let tries = 1; ; tries++) {
    await press(opener);
    await app.wait(50);
    try {
      await app.chooseMenuItem(item);
      // Dialogs are answered during a step of the driver: give one time to show.
      return await app.wait(300);
    } catch (error) {
      if (tries === 10) throw error;
      await app.wait(Math.random() * 400);
    }
  }
}
const act = (app: App, name: string, action: string) => choose(app, `text:${name} >> nth=0`, action, app.rightClick.bind(app));

test("connection: check, save, edit, delete", async () => {
  const app = await start();
  await picture(app, "00-welcome");
  await fillConnection(app, 47611, "Local", "wrong");
  await picture(app, "01-connection", "dialog");
  await app.press("text:Test");
  await app.waitFor("Test failed: Wrong Secret Access Key. Re-paste it — extra whitespace is the usual cause.");
  await app.clear("label:Secret Access Key");
  await app.type("label:Secret Access Key", "test/secret+key");
  await app.press("text:Test");
  await app.waitFor("Found 3 buckets");
  await app.press("text:Add");
  await app.waitFor("Connection added");
  await app.waitFor("3 buckets");
  await picture(app, "02-buckets");
  await app.press("label:alpha");
  await app.press("label:alpha");
  await app.waitFor("readme.txt");

  // Stored as a web page; shown as the PDF its name says.
  await app.press("label:Expand docs");
  await app.waitFor("page.pdf");
  await act(app, "page.pdf", "Preview");
  await app.waitFor("Open in Browser");
  await app.wait(1500);
  await picture(app, "16-pdf", "dialog");
  expect(app.shows("No inline preview available for this file type.")).toBe(false);
  await app.press("text:Close");

  await act(app, "Local", "Edit…");
  await app.waitFor("Save");
  await app.type("label:Name", " two");
  await app.press("text:Save");
  await app.waitFor("Local two");
  // The sidebar gets the buckets of an edited connection again.
  await app.waitFor("empty");

  app.onDialog(() => "Delete");
  await act(app, "Local two", "Delete…");
  await app.waitFor("Connection deleted");
  await app.waitFor("Welcome to Pailful");
});

test("browse: folders, history, filter, sort, selection", async () => {
  const app = await start();
  await fillConnection(app, 47612);
  await app.press("text:Add");
  await app.waitFor("label:Loading >> nth=1");
  // They turn around their middle: one as wide as the sidebar would swing its icon across the window.
  expect([0, 1].map((nth) => app.layout(`label:Loading >> nth=${nth}`)!.width)).toEqual([14, 17]);
  await picture(app, "23-loading");
  await app.waitFor("3 buckets");
  await app.press("text:alpha >> nth=0");
  await app.waitFor("readme.txt");
  await app.press("label:Expand docs");
  await app.waitFor("guide.md");
  await picture(app, "03-objects");
  await act(app, "docs", "Folder Size");
  await act(app, "docs", "Open");
  await app.waitFor("deep");
  await app.press("label:Back (⌘[)");
  await app.waitFor("readme.txt");
  await app.keyboard.press("mod+]");
  await app.waitFor("deep");
  await app.keyboard.press("mod+[");
  await app.waitFor("readme.txt");

  await app.type("label:Filter", "notes");
  await app.waitUntil(() => !app.shows("readme.txt"));
  expect(app.shows("notes 2.txt")).toBe(true);
  await app.clear("label:Filter");
  await app.waitFor("readme.txt");

  const order = () => app.texts().filter((text) => /^(notes|readme|archive|picture)/.test(text));
  expect(order()[1]).toBe("notes 2.txt");
  await app.press("text:Name");
  await app.waitUntil(() => order()[0] === "readme.txt");
  await app.press("text:Size");
  await app.waitUntil(() => order()[0] === "picture.png");

  await app.press("text:readme.txt");
  await app.waitFor("1 of 10 selected, 31 bytes");
  await picture(app, "04-selected");
  await app.keyboard.press("mod+a");
  await app.waitFor("10 of 10 selected");
  await app.press("text:notes 2.txt");
  await app.keyboard.press("up");
  await app.waitFor("1 of 10 selected, 5 bytes");
  await app.keyboard.press("backspace");
  await app.wait(300);
  expect(app.dialogs().at(-1)!.message).toContain("notes 10.txt");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("1 of 10 selected, 5 bytes"));
  // Any sooner and the two presses are a double click.
  await app.wait(700);
  await app.press("text:readme.txt");
  await app.keyboard.press("backspace");
  await app.wait(300);
  expect(app.dialogs().at(-1)!.title).toBe("Delete 1 item?");

  // The keyboard, as in Finder: a letter finds, the arrows unfold, space previews.
  await app.keyboard.press("d");
  await app.keyboard.press("right");
  await app.waitFor("guide.md");
  await app.keyboard.press("left");
  await app.waitUntil(() => !app.shows("guide.md"));
  await app.keyboard.press("shift+down");
  await app.waitFor("2 of 10 selected");
  await app.keyboard.press("escape");
  await app.wait(1100);
  await app.keyboard.press("r");
  await app.waitFor("1 of 10 selected, 31 bytes");
  await app.keyboard.press("space");
  await app.waitFor("A small text file.\nSecond line.");
});

test("objects: info, headers, preview, delete", async () => {
  const app = await startInAlpha(47613);
  await act(app, "readme.txt", "Get Info");
  await app.waitFor("max-age=60");
  await picture(app, "05-info", "dialog");
  await app.press("text:Close");
  await act(app, "readme.txt", "Edit Headers…");
  await app.waitFor("Save");
  await app.clear("label:Cache-Control");
  await app.type("label:Cache-Control", "no-store");
  await picture(app, "06-headers", "dialog");
  await app.press("text:Save");
  await app.waitFor("Updated");
  await act(app, "readme.txt", "Get Info");
  await app.waitFor("no-store");
  await app.waitFor("user_id");
  await app.press("text:Close");

  await act(app, "readme.txt", "Preview");
  await app.waitFor("A small text file.\nSecond line.");
  await picture(app, "07-text", "dialog");
  await app.press("text:Open in Browser");
  expect(app.openedUrls()[0]!.includes("X-Amz-Signature")).toBe(true);
  await app.press("text:Close");
  await act(app, "picture.png", "Preview");
  await app.waitFor("label:picture.png");
  await app.wait(400);
  await picture(app, "08-image", "dialog");
  await app.press("text:Close");
  await act(app, "archive.bin", "Preview");
  await app.waitFor("No inline preview available for this file type.");
  await app.press("text:Close");

  app.onDialog(() => "Delete");
  await act(app, "trash", "Delete…");
  await app.waitFor("9 items");
});

test("names: new folder, rename in the row", async () => {
  const app = await startInAlpha(47619);
  // Names are edited in their rows.
  await choose(app, "label:Actions", "New Folder");
  await app.waitFor("label:New name");
  await picture(app, "15-rename");
  const deletions = app.dialogs().length;
  await app.clear("label:New name");
  // Select all and delete are the field's here, not the list's.
  expect(app.dialogs().length).toBe(deletions);
  await app.type("label:New name", "reports");
  await app.submit("label:New name");
  await app.waitFor("text:reports");
  await app.press("text:readme.txt");
  await app.keyboard.press("enter");
  await app.waitFor("label:New name");
  await app.clear("label:New name");
  await app.type("label:New name", "about.txt");
  // Pressing another row ends the editing and keeps the name.
  await app.press("text:picture.png");
  await app.waitFor("text:about.txt");
  expect(app.shows("readme.txt")).toBe(false);

  // A new folder that comes while another name is edited must not take that name. run.sh makes it slow.
  await choose(app, "label:Actions", "New Folder");
  await app.press("text:about.txt");
  await app.keyboard.press("enter");
  await app.waitFor("label:New name");
  await app.clear("label:New name");
  await app.type("label:New name", "mine.txt");
  await app.waitFor("text:untitled folder");
  await app.wait(300);
  await app.submit("label:New name");
  await app.waitFor("text:mine.txt");
  expect(app.shows("untitled folder")).toBe(true);
  expect(app.shows("about.txt")).toBe(false);
});

// Downloads start with the system's save panel, which the driver cannot press: the integration tests cover them.
test("transfers: upload, copy, move", async () => {
  const app = await startInAlpha(47614);
  await app.dropFiles("id:objects", [`file://${files}/dropped.txt`]);
  await app.waitFor("dropped.txt");
  await app.waitFor("1 total");

  await picture(app, "09-transfers");

  await act(app, "moving", "Move to…");
  await app.waitFor("Filter folders");
  await choose(app, "label:Bucket", "beta");
  await app.waitFor("Destination: beta/");
  await app.waitFor("inbox");
  await app.press("text:inbox");
  await app.waitFor("Destination: beta/inbox/");
  // A folder that is ready late (see run.sh) does not replace the destination chosen meanwhile.
  await app.press("text:New Folder");
  await app.type("label:New folder name", "late");
  await app.press("text:Create");
  await app.press("text:beta >> nth=2");
  await app.waitFor("Destination: beta/");
  await app.waitUntil(() => !app.shows("Create"));
  await app.wait(500);
  expect(app.shows("Destination: beta/")).toBe(true);
  await app.press("text:inbox");
  await app.waitFor("Destination: beta/inbox/");
  await picture(app, "10-move", "dialog");
  await app.press("text:Move");
  await app.waitUntil(() => !app.shows("moving"));

  // One file with that name is there already: the app asks first.
  app.onDialog(() => "Replace");
  await act(app, "readme.txt", "Copy to…");
  await choose(app, "label:Bucket", "beta");
  await app.waitFor("inbox");
  await app.press("text:inbox");
  await app.press("text:Copy");
  await app.waitUntil(() => !app.window("dialog").state());
  expect(app.dialogs().at(-1)!.title).toBe("Replace existing item?");
  await app.press("text:Clear Finished");
  await app.waitUntil(() => !app.shows("Transfers"));

  await app.press("text:beta");
  await app.waitFor("inbox");
  await app.press("label:Expand inbox");
  await app.waitFor("moving");
  await app.press("label:Expand moving");
  await app.waitFor("one.txt");
  await app.waitFor("two.txt");

  // A retry asks before it replaces what came since the first try, which run.sh made fail.
  const retried = `file://${files}/retried.txt`;
  await app.dropFiles("id:objects", [retried]);
  await app.waitFor("1 failed");
  await app.dropFiles("id:objects", [retried]);
  await app.waitFor("retried.txt >> nth=1");
  await app.waitFor("Done · 8 bytes");
  const asked = app.dialogs().length;
  app.onDialog(() => "Cancel");
  await app.press("label:Retry");
  await app.waitUntil(() => app.dialogs().length > asked);
  expect(app.dialogs().at(-1)!.title).toBe("Replace existing item?");
  await app.wait(500);
  expect(app.shows("1 failed")).toBe(true);
  app.onDialog(() => "Replace");
  await app.press("label:Retry");
  await app.waitUntil(() => !app.shows("1 failed"));
});

test("dark: colors", async () => {
  const app = await startInAlpha(47615, "dark");
  await app.press("label:Expand docs");
  await app.waitFor("guide.md");
  await app.press("text:readme.txt");
  await picture(app, "11-dark");
  await act(app, "readme.txt", "Get Info");
  await app.waitFor("max-age=60");
  await picture(app, "12-dark-info", "dialog");
  await app.press("text:Close");
  await app.press("text:Local >> nth=0");
  await app.waitFor("Created 2 years ago");
  await app.press("label:beta");
  await picture(app, "22-buckets-dark");
});

test("large: 10,000 objects and a 4 MB text", async () => {
  const app = await start();
  await fillConnection(app, 47616);
  await app.press("text:Add");
  await app.waitFor("3 buckets");
  const timed = async (name: string, work: () => Promise<unknown>) => {
    const begin = Date.now();
    await work();
    console.log(`${name}: ${Date.now() - begin} ms`);
  };
  await timed("open", async () => {
    await app.press("text:empty >> nth=0");
    await app.waitFor("file-00000.txt");
  });
  await timed("select all", async () => {
    await app.press("text:file-00000.txt");
    await app.keyboard.press("mod+a");
    await app.waitFor("10000 of 10000 selected, 39 KB");
  });
  await timed("filter", async () => {
    await app.type("label:Filter", "0999");
    await app.waitFor("file-09990.txt");
  });
  await app.waitFor("11 of 11 selected, 43 bytes");
  await app.clear("label:Filter");
  await app.waitFor("file-00000.txt");
  await app.press("text:file-00000.txt");
  await app.keyboard.press("mod+a");
  await app.waitFor("10000 of 10000 selected, 39 KB");
  await timed("confirm deletion", async () => {
    await app.keyboard.press("backspace");
    await app.waitFor("Folders are deleted with everything in them. You can't undo this.");
  });
  await picture(app, "13-delete-many", "dialog");
  await timed("delete", async () => {
    await app.press("text:Delete");
    await app.waitFor("This folder is empty");
  });
  await app.press("text:beta");
  await app.waitFor("big.log");
  await timed("preview 4 MB", async () => {
    await act(app, "big.log", "Preview");
    await app.waitUntil(() => app.texts().some((text) => text.startsWith("A line of a long log")));
  });
  await picture(app, "14-long-text", "dialog");
});

/** Presses ⌘Q and tells whether the app went away. */
const quits = (app: App) =>
  app.keyboard.press("mod+q").then(() => app.wait(1000)).then(() => false, (error) => {
    if (String(error).includes("the host left")) return true;
    throw error;
  });

test("quit: asks only while a transfer runs", async () => {
  const app = await startInAlpha(47617);
  // The upload is slow (see run.sh).
  await app.dropFiles("id:objects", [`file://${files}/dropped.txt`]);
  await app.waitFor("1 running");
  app.onDialog(() => "Cancel");
  expect(await quits(app)).toBe(false);
  expect(app.dialogs().at(-1)!.title).toBe("Quit Pailful?");
  await app.waitFor("Done · 8 bytes");
  expect(await quits(app)).toBe(true);
});

test("quit: stops a transfer once confirmed", async () => {
  const app = await startInAlpha(47617);
  await app.dropFiles("id:objects", [`file://${files}/retried.txt`]);
  await app.waitFor("1 running");
  app.onDialog(() => "Quit");
  expect(await quits(app)).toBe(true);
});

test("inspect: preview beside the list, links", async () => {
  const app = await startInAlpha(47618);
  const close = "label:Hide preview (⇧⌘P)";
  // Opening a folder with a double click does not open the preview; clicking a row respects the closed state.
  await app.press("text:docs");
  await app.press("text:docs");
  await app.waitFor("guide.md");
  await app.wait(500);
  expect(app.layout(close)).toBe(null);
  await app.press("label:Back (⌘[)");
  await app.waitFor("text:docs");
  await app.press("text:docs");
  await app.wait(400);
  expect(app.layout(close)).toBe(null);
  await app.keyboard.press("mod+shift+p");
  await app.waitFor(close);
  await app.waitFor("Calculate Size");
  await app.press(close);
  await app.waitUntil(() => !app.layout(close));
  await app.press("text:readme.txt");
  await app.wait(400);
  expect(app.layout(close)).toBe(null);
  await app.keyboard.press("mod+shift+p");
  await app.waitFor(close);
  await app.waitFor("max-age=60");
  await app.waitFor("A small text file.\nSecond line.");
  await picture(app, "17-inspector-text");
  await app.press("text:picture.png");
  await app.waitFor("label:Preview of picture.png");
  await app.waitUntil(() => !app.shows("max-age=60"));
  await app.wait(400);
  await picture(app, "18-inspector-image");
  await app.press("text:docs");
  await app.press("text:Calculate Size");
  await app.waitUntil(() => !app.shows("Calculate Size"));

  await act(app, "readme.txt", "Copy Link");
  await app.waitFor("Link copied. Anyone with it can open the file for 1 hour.");
  expect(app.clipboard()!).toContain("/alpha/readme.txt?");
  expect(app.clipboard()!).toContain("X-Amz-Expires=3600");
  await act(app, "readme.txt", "Copy Path");
  await app.waitFor("Path copied");
  expect(app.clipboard()).toBe("readme.txt");
  // The bucket's address is asked for once.
  await act(app, "readme.txt", "Copy Public URL");
  await app.waitFor("Save and Copy");
  await app.type("label:Address", "cdn.example.com/");
  await picture(app, "19-public-address", "dialog");
  await app.press("text:Save and Copy");
  await app.waitFor("Public URL copied");
  expect(app.clipboard()).toBe("https://cdn.example.com/readme.txt");
  await app.dropFiles("id:objects", [`file://${files}/dropped.txt`]);
  await app.press("label:Copy public URL");
  await app.waitUntil(() => app.clipboard() === "https://cdn.example.com/dropped.txt");
});

test("locked: read-only", async () => {
  const app = await startInAlpha(47620);
  await act(app, "picture.png", "Copy Public URL");
  await app.type("label:Address", "cdn.example.com");
  await app.press("text:Save and Copy");
  await app.waitFor("Public URL copied");
  await app.press("text:readme.txt");
  await act(app, "readme.txt", "Copy Path");
  await app.waitUntil(() => app.clipboard() === "readme.txt");

  await choose(app, "text:Local >> nth=0", "Edit…", app.rightClick.bind(app));
  await app.press("text:Read-only");
  await picture(app, "20-read-only", "dialog");
  await app.press("text:Save");
  await app.waitFor("Connection updated");
  await app.waitFor("Read-only");
  const asked = app.dialogs().length;
  const refused = "“Local” is read-only. To change its files, turn that off in Edit Connection.";
  const isRefused = async (action: () => Promise<unknown>) => {
    await app.waitUntil(() => !app.shows(refused), { timeout: 10_000 });
    await action();
    await app.waitFor(refused);
  };
  await app.waitFor("text:readme.txt");
  await app.press("text:readme.txt");
  await isRefused(() => app.keyboard.press("backspace"));
  await isRefused(() => app.dropFiles("id:objects", [`file://${files}/retried.txt`]));
  expect(app.dialogs().length).toBe(asked);
  expect(app.shows("retried.txt")).toBe(false);
  await picture(app, "21-locked");
  // Editing the connection kept the address.
  await act(app, "picture.png", "Copy Public URL");
  await app.waitUntil(() => app.clipboard() === "https://cdn.example.com/picture.png");
});
