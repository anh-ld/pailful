import { cleanup, computed, effect, Image, keymap, openUrl, resource, Scroll, signal, Text, Video, View, WebView } from "nsh";
import { extensionOf } from "../lib/format";
import { baseName } from "../lib/paths";
import { formatJsonPreview, parseDelimited, PREVIEW_MAX_BYTES, previewKind } from "../lib/preview";
import { headObject, presignedUrl, readStart } from "../lib/s3";
import * as browser from "../stores/browser";
import { targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import type { Location } from "../stores/transfers";
import { Button, IconButton } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { EmptyState, Spinner } from "../ui/status";

function DelimitedTable(props: { rows: string[][] }) {
  const header = () => props.rows[0] ?? [];
  const body = () => props.rows.slice(1);
  return (
    <Scroll class="flex-1 rounded-md border border-border bg-background">
      <Scroll horizontal class="flex-1">
        <View class="min-w-full">
          <If when={header().length}>
            <View class="flex-row border-b border-border bg-muted px-2 py-1.5">
              <Each of={header()}>
                {(cell) => <Text class="w-36 shrink-0 truncate px-2 text-xs font-semibold text-foreground">{cell()}</Text>}
              </Each>
            </View>
          </If>
          <Each of={body()}>
            {(row, index) => (
              <View class={`flex-row border-b border-border/60 px-2 py-1 ${index() % 2 ? "bg-muted/50" : ""}`}>
                <Each of={row()}>
                  {(cell) => <Text class="w-36 shrink-0 truncate select-text px-2 font-mono text-xs text-foreground">{cell()}</Text>}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </Scroll>
  );
}

export function PreviewDialog(props: { object: Location; onClose: () => void }) {
  const { connectionId, bucket } = props.object;
  const currentKey = signal(props.object.key);
  const broken = signal(false);
  const dimensions = signal<{ width: number; height: number } | null>(null);
  const rawMode = signal(false);

  const siblings = computed(() => browser.rows().filter((row) => row.kind === "file").map((row) => row.key));
  const currentIndex = computed(() => siblings().indexOf(currentKey()));
  const canPrev = () => currentIndex() > 0;
  const canNext = () => currentIndex() >= 0 && currentIndex() < siblings().length - 1;

  const step = (delta: -1 | 1) => {
    const list = siblings();
    const next = list[currentIndex() + delta];
    if (!next) return;
    broken.set(false);
    dimensions.set(null);
    rawMode.set(false);
    browser.selectOnly(next);
    currentKey.set(next);
  };

  effect(() => {
    const unbind = keymap.bind({
      up: () => step(-1),
      left: () => step(-1),
      down: () => step(1),
      right: () => step(1),
      space: props.onClose,
    });
    cleanup(unbind);
  });

  const preview = resource(
    () => currentKey(),
    async (key, { signal }) => {
      const target = await targetOf(connectionId);
      const meta = await headObject(target, bucket, key, signal);
      const kind = previewKind(key, meta.contentType);
      const ext = extensionOf(key);
      // Media loads from a signed link; only text is read into the app.
      const start = kind === "text" ? await readStart(target, bucket, key, meta.size, PREVIEW_MAX_BYTES, signal) : null;
      const rawText = start ? new TextDecoder().decode(start.bytes) : null;
      const cut = !!start && !start.complete;
      const isJson = !cut && rawText !== null && (ext === "json" || meta.contentType?.startsWith("application/json"));
      const formattedJson = isJson ? formatJsonPreview(rawText) : null;
      const isCsv = rawText !== null && (ext === "csv" || meta.contentType?.startsWith("text/csv"));
      const isTsv = rawText !== null && (ext === "tsv" || meta.contentType?.startsWith("text/tab-separated-values"));
      const table = isCsv ? parseDelimited(rawText, ",") : isTsv ? parseDelimited(rawText, "\t") : null;
      // A web page named .pdf must not run here as one.
      const pdf = kind === "pdf" ? presignedUrl(target, bucket, key, "application/pdf") : "";
      return { kind, pdf, url: presignedUrl(target, bucket, key), text: rawText, formattedJson, table, cut };
    },
  );
  const fail = () => broken.set(true);
  const kind = () => (broken() ? "other" : preview()?.kind);
  const openInBrowser = () => void openUrl(preview()!.url).catch((error) => toast.error(`Couldn't open the browser: ${error}`));
  const hasRichToggle = () => !!(preview()?.formattedJson || preview()?.table);

  return (
    <Dialog
      title={baseName(currentKey())}
      width="wide"
      onClose={props.onClose}
      footer={
        <>
          <If when={siblings().length > 1}>
            <View class="flex-row items-center gap-1">
              <IconButton icon="back" label="Previous file" disabled={!canPrev()} small onPress={() => step(-1)} />
              <Text class="text-xs text-muted-foreground">{currentIndex() + 1} / {siblings().length}</Text>
              <IconButton icon="forward" label="Next file" disabled={!canNext()} small onPress={() => step(1)} />
            </View>
          </If>
          <If when={dimensions()}>
            {(size) => <Text class="text-xs text-muted-foreground">{size().width} × {size().height}</Text>}
          </If>
          <If when={hasRichToggle()}>
            <Button
              label={rawMode() ? (preview()?.table ? "Table" : "Formatted") : "Raw"}
              onPress={() => rawMode.update((value) => !value)}
            />
          </If>
          <View class="flex-1" />
          <Button label="Open in Browser" disabled={!preview()} onPress={openInBrowser} />
          <Button label="Close" variant="primary" onPress={props.onClose} />
        </>
      }
    >
      <View class="h-[440px] px-5">
        <If when={preview.error()}>
          {(error) => <EmptyState title="Couldn't load the preview" description={String(error())} />}
        </If>
        <If when={preview.loading()}>
          <View class="flex-1 items-center justify-center"><Spinner /></View>
        </If>
        <If when={!preview.loading() && kind() === "image"}>
          <Image src={preview()!.url} class="flex-1 object-contain" onLoad={({ size }) => dimensions.set(size)} onError={fail} accessibilityLabel={baseName(currentKey())} />
        </If>
        <If when={!preview.loading() && (kind() === "video" || kind() === "audio")}>
          <Video src={preview()!.url} controls paused={kind() === "video"} class="flex-1 rounded-md bg-muted" onError={fail} />
        </If>
        <If when={!preview.loading() && kind() === "pdf"}>
          <WebView src={preview()!.pdf} allowNavigation={[new URL(preview()!.pdf).hostname]} javaScriptEnabled={false} incognito class="flex-1" onError={fail} />
        </If>
        <If when={!preview.loading() && kind() === "text" && !rawMode() ? preview()?.table : null}>
          {(rows) => <DelimitedTable rows={rows()} />}
        </If>
        <If when={!preview.loading() && kind() === "text" && (rawMode() || !preview()?.table)}>
          <Scroll class="flex-1 rounded-md border border-border bg-background" contentClass="p-3">
            <Text class="select-text font-mono text-xs text-foreground">{(!rawMode() && preview()?.formattedJson) || preview()!.text || ""}</Text>
          </Scroll>
        </If>
        <If when={!preview.loading() && kind() === "other"}>
          <EmptyState title="No inline preview available for this file type." />
        </If>
        <If when={!preview.loading() && preview()?.cut}>
          <Text class="pt-2 text-xs text-warning">Preview truncated to 4 MB. Open the file in a browser for the complete content.</Text>
        </If>
      </View>
    </Dialog>
  );
}
