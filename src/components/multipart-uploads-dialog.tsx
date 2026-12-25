import { resource, Scroll, signal, Text, View } from "nsh";
import { eachLimit } from "../lib/async";
import { count, messageOf, relativeDate } from "../lib/format";
import { abortMultipart, listMultipartUploads, type MultipartUploadInfo } from "../lib/s3";
import { confirm } from "../stores/commands";
import { targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { EmptyState, Spinner } from "../ui/status";

export function MultipartUploadsDialog(props: { connectionId: string; bucket: string; onClose: () => void }) {
  const { connectionId, bucket } = props;
  const busyId = signal<string | null>(null);
  const abortingAll = signal(false);

  const uploads = resource(async ({ signal }) => listMultipartUploads(await targetOf(connectionId), bucket, signal));

  const abortOne = async (upload: MultipartUploadInfo) => {
    busyId.set(upload.uploadId);
    try {
      await abortMultipart(await targetOf(connectionId), bucket, upload.key, upload.uploadId);
      uploads.mutate((uploads() ?? []).filter((item) => item.uploadId !== upload.uploadId));
      toast.success("Upload aborted");
    } catch (error) {
      toast.error(`Couldn't abort upload: ${messageOf(error)}`);
    } finally {
      busyId.set(null);
    }
  };

  const abortAll = async () => {
    const list = uploads() ?? [];
    if (!list.length) return;
    if (!(await confirm(`Abort ${count(list.length, "incomplete upload")}?`, "Unfinished multipart parts will be deleted from this bucket.", "Abort All"))) return;
    abortingAll.set(true);
    let failed = 0;
    try {
      const target = await targetOf(connectionId);
      await eachLimit(list, 4, async (upload) => {
        try {
          await abortMultipart(target, bucket, upload.key, upload.uploadId);
        } catch {
          failed++;
        }
      });
      uploads.refetch();
      if (failed) toast.error(`Aborted ${list.length - failed} of ${list.length} uploads (${failed} failed).`);
      else toast.success(`Aborted ${count(list.length, "upload")}`);
    } catch (error) {
      toast.error(`Couldn't abort uploads: ${messageOf(error)}`);
    } finally {
      abortingAll.set(false);
    }
  };

  return (
    <Dialog
      title={`Incomplete Uploads · ${bucket}`}
      width="wide"
      onClose={props.onClose}
      footer={
        <>
          <If when={(uploads() ?? []).length > 0}>
            <Button label="Abort All" variant="destructive" busy={abortingAll()} disabled={abortingAll() || !!busyId()} onPress={() => void abortAll()} />
          </If>
          <View class="flex-1" />
          <Button label="Close" variant="primary" onPress={props.onClose} />
        </>
      }
    >
      <View class="h-[340px] px-5">
        <If when={uploads.loading()}>
          <View class="flex-1 items-center justify-center"><Spinner /></View>
        </If>
        <If when={!uploads.loading() && uploads.error()}>
          {(error) => <EmptyState title="Couldn't load incomplete uploads" description={String(error())} />}
        </If>
        <If when={!uploads.loading() && !uploads.error() && !(uploads() ?? []).length}>
          <EmptyState title="No incomplete uploads" description="There are no unfinished multipart uploads in this bucket." />
        </If>
        <If when={!uploads.loading() && !uploads.error() && (uploads() ?? []).length > 0}>
          <Scroll class="flex-1 rounded-md border border-border bg-background" contentClass="p-1">
            <Each of={uploads() ?? []} key={(item) => item.uploadId}>
              {(item) => (
                <View class="flex-row items-center gap-3 border-b border-border/60 px-3 py-2">
                  <View class="min-w-0 flex-1">
                    <Text class="truncate text-sm font-medium text-foreground">{item().key}</Text>
                    <Text class="truncate font-mono text-xs text-muted-foreground">
                      {item().initiated ? `Started ${relativeDate(item().initiated)} · ` : ""}{item().uploadId.slice(0, 16)}…
                    </Text>
                  </View>
                  <Button
                    label="Abort"
                    busy={busyId() === item().uploadId}
                    disabled={abortingAll() || (!!busyId() && busyId() !== item().uploadId)}
                    onPress={() => void abortOne(item())}
                  />
                </View>
              )}
            </Each>
          </Scroll>
        </If>
      </View>
    </Dialog>
  );
}
