import { computed, Image, resource, Scroll, signal, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { count, formatSize, fullDate, kindOf } from "../lib/format";
import { baseName } from "../lib/paths";
import { previewKind } from "../lib/preview";
import { totalSize } from "../lib/rows";
import { headObject, presignedUrl, readStart } from "../lib/s3";
import type { ObjectInfo } from "../lib/types";
import * as browser from "../stores/browser";
import * as commands from "../stores/commands";
import { targetOf } from "../stores/connections";
import { Button, IconButton } from "../ui/button";
import { SystemIcon } from "../ui/system-icon";
import { HEADERS } from "./info-dialog";
import { copyActions } from "./toolbar";

/** The arrow keys pass many files: only one that stays selected is worth a download. */
const PAUSE = 300;
/** Larger images wait for the Preview button. */
const MAX_IMAGE = 5 * 1024 ** 2;
const TEXT_START = 4 * 1024;

function Detail(props: { label: string; value: string | null | undefined }) {
  return (
    <If when={props.value}>
      {(value) => (
        <View>
          <Text class="text-xs text-muted-foreground">{props.label}</Text>
          <Text class="select-text text-sm text-foreground">{value()}</Text>
        </View>
      )}
    </If>
  );
}

function FileDetails(props: { file: ObjectInfo }) {
  const { file } = props;
  const place = browser.place()!;
  const details = resource(async ({ signal }) => {
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    signal.throwIfAborted();
    const target = await targetOf(place.connectionId);
    const meta = await headObject(target, place.bucket, file.key, signal);
    const kind = previewKind(file.key, meta.contentType);
    // An archived file has details, but can't be read.
    const start = kind === "text" ? await readStart(target, place.bucket, file.key, meta.size, TEXT_START, signal).catch(() => null) : null;
    return {
      meta,
      kind,
      image: kind === "image" && meta.size <= MAX_IMAGE ? presignedUrl(target, place.bucket, file.key) : null,
      text: start && new TextDecoder().decode(start.bytes),
    };
  });
  const broken = signal(false);
  const dimensions = signal<{ width: number; height: number } | null>(null);
  const image = () => (broken() ? null : details()?.image);
  const icon = () => details()?.kind ?? previewKind(file.key, browser.contentType(file));
  return (
    <View class="gap-3 p-4">
      <View class="h-44 items-center justify-center overflow-hidden">
        <If when={image()}>
          {(url) => <Image src={url()} class="h-44 w-full object-contain" onLoad={({ size }) => dimensions.set(size)} onError={() => broken.set(true)} accessibilityLabel={`Preview of ${baseName(file.key)}`} />}
        </If>
        <If when={!image() && details()?.text}>
          {(text) => (
            <View class="h-44 w-full overflow-hidden rounded-md border border-border p-2">
              <Text class="font-mono text-xs text-foreground">{text()}</Text>
            </View>
          )}
        </If>
        <If when={!image() && !details()?.text}><SystemIcon name={icon()} class="size-20" /></If>
      </View>
      <Text class="select-text text-base font-semibold text-foreground">{baseName(file.key)}</Text>
      <View class="flex-row items-center gap-2">
        <Button label="Preview" onPress={() => commands.preview(file.key)} />
        <Button label="Download…" onPress={() => void commands.download([file.key])} />
        <IconButton icon="link" label="Copy link, URL or path" onPress={() => void Menu.popup(copyActions([file.key]))} />
      </View>
      <If when={details.error()}>{(error) => <Text class="text-sm text-destructive">Couldn't load the details: {String(error())}</Text>}</If>
      <Detail label="Kind" value={details() && kindOf(details()!.meta.contentType ?? "application/octet-stream")} />
      <Detail label="Dimensions" value={dimensions() && `${dimensions()!.width} × ${dimensions()!.height}`} />
      <Detail label="Size" value={formatSize(file.size)} />
      <Detail label="Modified" value={fullDate(file.lastModified)} />
      <Detail label="Path" value={file.key} />
      <Detail label="ETag" value={details()?.meta.etag} />
      <Each of={HEADERS} key={([key]) => key}>{(header) => <Detail label={header()[1]} value={details()?.meta[header()[0]]} />}</Each>
      <Each of={Object.entries(details()?.meta.metadata ?? {})} key={([key]) => key}>{(entry) => <Detail label={entry()[0]} value={entry()[1]} />}</Each>
    </View>
  );
}

/** What is selected, beside the list: Finder's preview pane. It only reads. */
export function Inspector() {
  const chosen = computed(() => browser.rows().filter((row) => row.kind !== "note" && browser.selection().has(row.key)));
  const only = () => (chosen().length === 1 ? chosen()[0]! : null);
  const file = () => {
    const row = only();
    return row?.kind === "file" ? row.file : null;
  };
  const folder = () => (only()?.kind === "folder" ? only()!.key : null);
  const size = () => totalSize(chosen(), browser.selection(), browser.folderSize);
  return (
    <Scroll class="flex-1">
      <Each of={[file()].filter((item) => item !== null)} key={(item) => `${item.key}\n${item.lastModified}`}>{(item) => <FileDetails file={item()} />}</Each>
      <If when={!file() && chosen().length}>
        <View class="items-center gap-2 p-4 pt-12">
          <SystemIcon name={folder() ? "folder" : "other"} class="size-20" />
          <Text class="text-center text-base font-semibold text-foreground">{folder() ? baseName(folder()!) : count(chosen().length, "item")}</Text>
          <If when={size() !== null}><Text class="text-sm text-muted-foreground">{formatSize(size() ?? 0)}</Text></If>
          <If when={size() === null ? folder() : null}>
            {(key) => <Button label="Calculate Size" busy={browser.folderSize(key()) === "loading"} onPress={() => void browser.measureFolder(key())} />}
          </If>
        </View>
      </If>
      <If when={!chosen().length}><Text class="p-4 pt-12 text-center text-sm text-muted-foreground">Select an item to see it here.</Text></If>
    </Scroll>
  );
}
