import { resource, Scroll, signal, Text, View } from "nsh";
import { formatSize, fullDate, messageOf } from "../lib/format";
import { baseName } from "../lib/paths";
import { headObject, updateMetadata } from "../lib/s3";
import type { ObjectMetadata } from "../lib/types";
import { objectsChanged } from "../stores/browser";
import { targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import type { Location } from "../stores/transfers";
import { Button, IconButton } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { TextField } from "../ui/field";
import { EmptyState, Spinner } from "../ui/status";

export const HEADERS = [
  ["contentType", "Content-Type"],
  ["cacheControl", "Cache-Control"],
  ["contentDisposition", "Content-Disposition"],
  ["contentEncoding", "Content-Encoding"],
  ["contentLanguage", "Content-Language"],
] as const;

function keyProblem(key: string) {
  if (!/^[a-z]/.test(key)) return "Must start with a lowercase letter";
  if (!/^[a-z0-9-]+$/.test(key)) return "Only lowercase a–z, 0–9 and hyphens";
  return key.length > 64 ? "At most 64 characters" : null;
}

const Heading = (props: { text: string }) => <Text class="pt-2 text-xs font-semibold text-muted-foreground">{props.text}</Text>;

function Line(props: { label: string; value: string | null }) {
  return (
    <View class="flex-row gap-3">
      <Text class="w-36 shrink-0 text-sm text-muted-foreground">{props.label}</Text>
      <Text class="select-text min-w-0 flex-1 text-sm text-foreground">{props.value || "—"}</Text>
    </View>
  );
}

function Editor(props: { object: Location; meta: ObjectMetadata; onClose: () => void }) {
  const headers = signal(Object.fromEntries(HEADERS.map(([key]) => [key, props.meta[key] ?? ""])));
  const rows = signal(Object.entries(props.meta.metadata).map(([key, value], id) => ({ id, key, value })));
  const saving = signal(false);
  let nextId = rows().length;

  const changeRow = (id: number, part: { key?: string; value?: string }) =>
    rows.update((list) => list.map((row) => (row.id === id ? { ...row, ...part } : row)));
  const problem = (row: { id: number; key: string }) => {
    if (!row.key) return null;
    if (rows().some((other) => other.id !== row.id && other.key === row.key)) return "Another row has this name";
    // The server already took the names the file has.
    return row.key in props.meta.metadata ? null : keyProblem(row.key);
  };

  const save = async () => {
    saving.set(true);
    try {
      const values = Object.fromEntries(HEADERS.map(([key]) => [key, headers()[key]!.trim() || null]));
      const metadata = Object.fromEntries(rows().filter((row) => row.key).map((row) => [row.key, row.value.trim()]));
      const { connectionId, bucket, key } = props.object;
      await updateMetadata(await targetOf(connectionId), bucket, key, { ...props.meta, ...values, metadata });
      objectsChanged(props.object);
      toast.success("Updated");
      props.onClose();
    } catch (error) {
      toast.error(`Update failed: ${messageOf(error)}`);
      saving.set(false);
    }
  };

  return (
    <View class="gap-2">
      <Heading text="Headers" />
      <Each of={HEADERS} key={([key]) => key}>
        {(header) => (
          <View class="flex-row items-center gap-3">
            <Text class="w-36 text-sm text-muted-foreground">{header()[1]}</Text>
            <View class="flex-1">
              <TextField label={header()[1]} placeholder="—" value={headers()[header()[0]]!} onChange={(value) => headers.update((all) => ({ ...all, [header()[0]]: value }))} />
            </View>
          </View>
        )}
      </Each>
      <Heading text="Custom Metadata" />
      <Each of={rows()} key={(row) => row.id}>
        {(row) => (
          <View class="gap-1">
            <View class="flex-row items-center gap-2">
              <View class="flex-1"><TextField label="Metadata name" placeholder="name" invalid={!!problem(row())} value={row().key} onChange={(key) => changeRow(row().id, { key })} /></View>
              <View class="flex-1"><TextField label="Metadata value" placeholder="value" value={row().value} onChange={(value) => changeRow(row().id, { value })} /></View>
              <IconButton icon="trash" label="Remove" tone="muted" onPress={() => rows.update((list) => list.filter((other) => other.id !== row().id))} />
            </View>
            <If when={problem(row())}>{(text) => <Text class="text-xs text-destructive">{text()}</Text>}</If>
          </View>
        )}
      </Each>
      <View class="flex-row"><Button icon="plus" label="Add" onPress={() => rows.update((list) => [...list, { id: nextId++, key: "", value: "" }])} /></View>
      <View class="flex-row justify-end gap-2 pt-3">
        <Button label="Cancel" onPress={props.onClose} disabled={saving()} />
        <Button label="Save" variant="primary" busy={saving()} disabled={rows().some(problem)} onPress={() => void save()} />
      </View>
    </View>
  );
}

export function InfoDialog(props: { object: Location; edit: boolean; onClose: () => void }) {
  const name = baseName(props.object.key);
  const meta = resource(async ({ signal }) => headObject(await targetOf(props.object.connectionId), props.object.bucket, props.object.key, signal));
  return (
    <Dialog title={props.edit ? `Edit Headers · ${name}` : name} onClose={props.onClose}>
      <If when={!meta.loading() && !meta.error()} else={<View class="h-40 items-center justify-center"><If when={meta.error()} else={<Spinner />}>{(error) => <EmptyState title="Couldn't load the details" description={String(error())} />}</If></View>}>
        <Scroll class="shrink" contentClass="gap-2 px-5 pb-5">
          <Line label="Key" value={props.object.key} />
          <Line label="Size" value={formatSize(meta()!.size)} />
          <Line label="Modified" value={fullDate(meta()!.lastModified)} />
          <Line label="ETag" value={meta()!.etag} />
          <If when={!props.edit} else={<Editor object={props.object} meta={meta()!} onClose={props.onClose} />}>
            <Heading text="Headers" />
            <Each of={HEADERS} key={([key]) => key}>{(header) => <Line label={header()[1]} value={meta()![header()[0]]} />}</Each>
            <Heading text="Custom Metadata" />
            <If when={Object.keys(meta()!.metadata).length} else={<Text class="text-sm text-muted-foreground">None</Text>}>
              <Each of={Object.entries(meta()!.metadata)} key={([key]) => key}>{(entry) => <Line label={entry()[0]} value={entry()[1]} />}</Each>
            </If>
            <View class="flex-row justify-end pt-3"><Button label="Close" onPress={props.onClose} /></View>
          </If>
        </Scroll>
      </If>
    </Dialog>
  );
}
