import { Image, openUrl, resource, Scroll, signal, Text, Video, View, WebView } from "nsh";
import { baseName } from "../lib/paths";
import { PREVIEW_MAX_BYTES, previewKind } from "../lib/preview";
import { headObject, presignedUrl, readStart } from "../lib/s3";
import { targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import type { Location } from "../stores/transfers";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { EmptyState, Spinner } from "../ui/status";

export function PreviewDialog(props: { object: Location; onClose: () => void }) {
  const { connectionId, bucket, key } = props.object;
  const preview = resource(async ({ signal }) => {
    const target = await targetOf(connectionId);
    const meta = await headObject(target, bucket, key, signal);
    const kind = previewKind(key, meta.contentType);
    // Media loads from a signed link; only text is read into the app.
    const start = kind === "text" ? await readStart(target, bucket, key, meta.size, PREVIEW_MAX_BYTES, signal) : null;
    // A web page named .pdf must not run here as one.
    const pdf = kind === "pdf" ? presignedUrl(target, bucket, key, "application/pdf") : "";
    return { kind, pdf, url: presignedUrl(target, bucket, key), text: start && new TextDecoder().decode(start.bytes), cut: !!start && !start.complete };
  });
  const broken = signal(false);
  const fail = () => broken.set(true);
  const kind = () => (broken() ? "other" : preview()?.kind);
  const openInBrowser = () => void openUrl(preview()!.url).catch((error) => toast.error(`Couldn't open the browser: ${error}`));

  return (
    <Dialog
      title={baseName(key)}
      width="wide"
      onClose={props.onClose}
      footer={
        <>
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
        <If when={kind() === "image"}>
          <Image src={preview()!.url} class="flex-1 object-contain" onError={fail} accessibilityLabel={baseName(key)} />
        </If>
        <If when={kind() === "video" || kind() === "audio"}>
          <Video src={preview()!.url} controls paused={kind() === "video"} class="flex-1 rounded-md bg-muted" onError={fail} />
        </If>
        <If when={kind() === "pdf"}>
          <WebView src={preview()!.pdf} allowNavigation={[new URL(preview()!.pdf).hostname]} javaScriptEnabled={false} incognito class="flex-1" onError={fail} />
        </If>
        <If when={kind() === "text"}>
          <Scroll class="flex-1 rounded-md border border-border bg-background" contentClass="p-3">
            <Text class="select-text font-mono text-xs text-foreground">{preview()!.text ?? ""}</Text>
          </Scroll>
        </If>
        <If when={kind() === "other"}>
          <EmptyState title="No inline preview available for this file type." />
        </If>
        <If when={preview()?.cut}>
          <Text class="pt-2 text-xs text-warning">Preview truncated to 4 MB. Open the file in a browser for the complete content.</Text>
        </If>
      </View>
    </Dialog>
  );
}
