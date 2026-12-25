import { Scroll, signal, Text, View } from "nsh";
import { eachLimit } from "../lib/async";
import { count, messageOf } from "../lib/format";
import { headObject, updateMetadata } from "../lib/s3";
import { objectsChanged } from "../stores/browser";
import { targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import type { Location } from "../stores/transfers";
import { Button, IconButton } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { TextField } from "../ui/field";
import { HEADERS } from "./info-dialog";

function keyProblem(key: string) {
  if (!/^[a-z]/.test(key)) return "Must start with a lowercase letter";
  if (!/^[a-z0-9-]+$/.test(key)) return "Only lowercase a–z, 0–9 and hyphens";
  return key.length > 64 ? "At most 64 characters" : null;
}

export function BatchHeadersDialog(props: { place: Location; keys: string[]; onClose: () => void }) {
  const { place, keys } = props;
  const headers = signal<Record<string, string>>(Object.fromEntries(HEADERS.map(([key]) => [key, ""])));
  const rows = signal<{ id: number; key: string; value: string }[]>([]);
  const saving = signal(false);
  const done = signal(0);
  let nextId = 0;

  const changeRow = (id: number, part: { key?: string; value?: string }) =>
    rows.update((list) => list.map((row) => (row.id === id ? { ...row, ...part } : row)));
  const problem = (row: { id: number; key: string }) => {
    if (!row.key) return null;
    if (rows().some((other) => other.id !== row.id && other.key === row.key)) return "Another row has this name";
    return keyProblem(row.key);
  };

  const hasChanges = () =>
    HEADERS.some(([key]) => headers()[key]!.trim().length > 0) || rows().some((row) => row.key.trim().length > 0);

  const save = async () => {
    if (saving() || !hasChanges() || rows().some(problem)) return;
    saving.set(true);
    done.set(0);
    let failed = 0;
    try {
      const target = await targetOf(place.connectionId);
      const headerUpdates = Object.fromEntries(
        HEADERS.map(([key]) => [key, headers()[key]!.trim()]).filter((entry): entry is [string, string] => !!entry[1]),
      );
      const metaUpdates = Object.fromEntries(rows().filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value.trim()]));
      await eachLimit(keys, 4, async (key) => {
        try {
          const meta = await headObject(target, place.bucket, key);
          await updateMetadata(target, place.bucket, key, {
            ...meta,
            ...headerUpdates,
            metadata: { ...meta.metadata, ...metaUpdates },
          });
          objectsChanged({ ...place, key });
        } catch {
          failed++;
        } finally {
          done.update((n) => n + 1);
        }
      });
      if (failed) toast.error(`Updated ${keys.length - failed} of ${keys.length} files (${failed} failed).`);
      else toast.success(`Updated ${count(keys.length, "file")}`);
      props.onClose();
    } catch (error) {
      toast.error(`Update failed: ${messageOf(error)}`);
      saving.set(false);
    }
  };

  return (
    <Dialog
      title={`Edit Headers · ${count(keys.length, "file")}`}
      onClose={props.onClose}
      footer={
        <>
          <If when={saving()}>
            <Text class="text-xs text-muted-foreground">{done()} / {keys.length}</Text>
          </If>
          <View class="flex-1" />
          <Button label="Cancel" disabled={saving()} onPress={props.onClose} />
          <Button label="Save" variant="primary" busy={saving()} disabled={!hasChanges() || rows().some(problem) || saving()} onPress={() => void save()} />
        </>
      }
    >
      <Scroll class="shrink" contentClass="gap-2 px-5 pb-2">
        <Text class="text-xs text-muted-foreground">Leave fields blank to keep each file's existing value.</Text>
        <Text class="pt-1 text-xs font-semibold text-muted-foreground">Headers</Text>
        <Each of={HEADERS} key={([key]) => key}>
          {(header) => (
            <View class="flex-row items-center gap-3">
              <Text class="w-36 text-sm text-muted-foreground">{header()[1]}</Text>
              <View class="flex-1">
                <TextField label={header()[1]} placeholder="Keep existing" value={headers()[header()[0]]!} onChange={(value) => headers.update((all) => ({ ...all, [header()[0]]: value }))} />
              </View>
            </View>
          )}
        </Each>
        <Text class="pt-2 text-xs font-semibold text-muted-foreground">Custom Metadata</Text>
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
        <View class="flex-row pt-1">
          <Button icon="plus" label="Add" onPress={() => rows.update((list) => [...list, { id: nextId++, key: "", value: "" }])} />
        </View>
      </Scroll>
    </Dialog>
  );
}
