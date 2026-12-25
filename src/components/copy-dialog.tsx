import { effect, List, Scroll, signal, Text, untracked, View } from "nsh";
import { Button as PressArea } from "nsh/base";
import { friendlyConnectionError } from "../lib/connection-errors";
import { count, messageOf } from "../lib/format";
import { baseName, copyProblem } from "../lib/paths";
import { createFolder, exists, listFolder } from "../lib/s3";
import { attempt, mayReplace } from "../stores/commands";
import { bucketListOf, bucketsOf, connectionById, connections, isReadOnly, loadBuckets, targetOf } from "../stores/connections";
import { objectsChanged } from "../stores/browser";
import { toast } from "../stores/toasts";
import { enqueueCopies, type Location } from "../stores/transfers";
import { Button, IconButton } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, TextField } from "../ui/field";
import { Icon } from "../ui/icon";
import { SystemIcon } from "../ui/system-icon";
import { Select } from "../ui/select";

interface Node {
  open: boolean;
  /** null while loading */
  children: string[] | null;
  error?: string;
}
interface Line {
  prefix: string;
  depth: number;
  note?: string;
}

export function CopyDialog(props: { from: Location; keys: string[]; move: boolean; onClose: () => void }) {
  const { from, keys, move } = props;
  const connectionId = signal(from.connectionId);
  const bucket = signal<string | null>(from.bucket);
  const chosen = signal("");
  const tree = signal<Record<string, Node>>({});
  const filter = signal("");
  const folderName = signal<string | null>(null);
  const working = signal(false);
  const creating = signal(false);
  // Closing the window calls off what has not been queued yet.
  const cancel = new AbortController();
  const close = () => {
    cancel.abort();
    props.onClose();
  };

  const load = async (prefix: string) => {
    const [id, name] = [connectionId(), bucket()];
    if (!name) return;
    const put = (node: Node) => {
      if (connectionId() === id && bucket() === name) tree.update((all) => ({ ...all, [prefix]: node }));
    };
    put({ open: true, children: null });
    try {
      put({ open: true, children: (await listFolder(await targetOf(id), name, prefix)).folders });
    } catch (error) {
      put({ open: true, children: [], error: messageOf(error) });
    }
  };
  const start = () => {
    chosen.set("");
    tree.set({});
    void load("");
  };
  const changeConnection = async (id: string) => {
    connectionId.set(id);
    bucket.set(null);
    tree.set({});
    await loadBuckets(id);
    const list = bucketNames();
    if (connectionId() !== id || bucket() || !list.length) return;
    bucket.set(list[0]!);
    start();
  };
  const changeBucket = (name: string) => {
    bucket.set(name);
    start();
  };
  const buckets = () => bucketsOf(connectionId());
  const bucketNames = () => {
    const names = bucketListOf(connectionId()).map((item) => item.name);
    return connectionId() === from.connectionId && !names.includes(from.bucket) ? [from.bucket, ...names] : names;
  };
  effect(() => untracked(() => {
    if (!buckets()) void loadBuckets(connectionId());
    void load("");
  }));

  const toggle = (prefix: string) => {
    const node = tree()[prefix];
    if (!node || node.error) return void load(prefix);
    tree.update((all) => ({ ...all, [prefix]: { ...node, open: !node.open } }));
  };

  const lines = (): Line[] => {
    const query = filter().trim().toLowerCase();
    const matches = (prefix: string): boolean =>
      !query || baseName(prefix).toLowerCase().includes(query) || !!tree()[prefix]?.children?.some(matches);
    const below = (prefix: string, depth: number): Line[] => {
      const node = tree()[prefix];
      if (!node?.open) return [];
      if (node.error) return [{ prefix, depth, note: node.error }];
      if (!node.children) return [{ prefix, depth, note: "Loading…" }];
      const shown = node.children.filter(matches);
      if (!shown.length) return [{ prefix, depth, note: query ? "No matching folders" : "No subfolders" }];
      return shown.flatMap((child) => [{ prefix: child, depth }, ...below(child, depth + 1)]);
    };
    return [{ prefix: "", depth: 0 }, ...below("", 1)];
  };

  const addFolder = () =>
    attempt("New folder", async () => {
      const name = folderName()?.trim().replace(/^\/+|\/+$/g, "");
      if (!name) return folderName.set(null);
      if (creating()) return;
      const parent = chosen();
      const place = { connectionId: connectionId(), bucket: bucket()!, key: `${parent}${name}/` };
      const isHere = () => connectionId() === place.connectionId && bucket() === place.bucket;
      creating.set(true);
      try {
        const target = await targetOf(place.connectionId);
        if (await exists(target, place.bucket, place.key)) throw new Error(`"${name}" already exists.`);
        await createFolder(target, place.bucket, place.key);
        objectsChanged(place);
        folderName.set(null);
        if (isHere()) await load(parent);
        // What the user chose meanwhile stays chosen.
        if (isHere() && chosen() === parent) chosen.set(place.key);
      } finally {
        creating.set(false);
      }
    });

  const problem = () => {
    const source = connectionById(from.connectionId);
    const destination = connectionById(connectionId());
    const name = bucket();
    const list = buckets();
    if (!name && list?.state === "failed") return friendlyConnectionError(new Error(list.error), !!destination?.bucketFilter);
    if (!source || !destination || !name) return "Choose a destination bucket.";
    if (destination.readOnly) return `“${destination.name}” is read-only. Choose another connection.`;
    return copyProblem({ connection: source, bucket: from.bucket }, keys, { connection: destination, bucket: name }, chosen());
  };

  const confirm = () =>
    attempt(move ? "Move" : "Copy", async () => {
      const to = { connectionId: connectionId(), bucket: bucket()!, key: chosen() };
      working.set(true);
      try {
        const choice = await mayReplace(to, keys.map((key) => baseName(key) + (key.endsWith("/") ? "/" : "")));
        if (choice.action === "cancel") return;
        const kept = choice.action === "skip" ? keys.filter((key) => !choice.taken.has(baseName(key) + (key.endsWith("/") ? "/" : ""))) : keys;
        if (!kept.length) {
          toast.info("All selected items already exist and were skipped.");
          return props.onClose();
        }
        if (cancel.signal.aborted) return;
        await enqueueCopies(from, kept, to, move, cancel.signal);
        toast.info(move ? "Moving. Each original is removed once its copy is done." : "Copying.");
        props.onClose();
      } catch (error) {
        if (!cancel.signal.aborted) throw error;
      } finally {
        working.set(false);
      }
    });

  return (
    <Dialog
      title={`${move ? "Move" : "Copy"} ${keys.length === 1 ? `“${baseName(keys[0]!)}”` : count(keys.length, "item")} to…`}
      onClose={close}
      footer={
        <>
          <Button icon="newFolder" label="New Folder" disabled={!bucket() || isReadOnly(connectionId())} onPress={() => folderName.set("")} />
          <View class="flex-1" />
          <Button label="Cancel" onPress={close} />
          <Button label={move ? "Move" : "Copy"} variant="primary" busy={working()} disabled={!!problem() || creating()} onPress={() => void confirm()} />
        </>
      }
    >
      <View class="shrink gap-3 px-5">
        <View class="flex-row gap-3">
          <View class="flex-1">
            <Field label="Connection">
              <Select label="Connection" value={connectionId()} items={connections().map(({ id, name }) => ({ value: id, title: name }))} onChange={(id) => void changeConnection(id)} />
            </Field>
          </View>
          <View class="flex-1">
            <Field label="Bucket">
              <Select
                label="Bucket"
                value={bucket()}
                placeholder={buckets()?.state === "loading" ? "Loading…" : "Choose a bucket"}
                items={bucketNames().map((name) => ({ value: name, title: name }))}
                onChange={changeBucket}
              />
            </Field>
          </View>
        </View>
        <TextField label="Filter folders" icon="search" placeholder="Filter folders" value={filter()} onChange={filter.set} />
        <Scroll class="h-60 rounded-md border border-border bg-background" contentClass="p-1">
          <List viewport="parent" estimatedItemSize={24} each={bucket() ? lines() : []} keyExtractor={(line) => `${line.note ? "note" : "folder"} ${line.prefix}`}>
            {(line) => (
              <If
                when={!line().note}
                else={<Text class="py-1 text-xs italic text-muted-foreground" style={{ paddingLeft: line().depth * 16 + 26 }}>{line().note ?? ""}</Text>}
              >
                <View class={`h-6 flex-row items-center gap-1 rounded ${chosen() === line().prefix ? "bg-highlight" : ""}`} style={{ paddingLeft: line().depth * 16 + 4 }}>
                  <IconButton
                    icon={tree()[line().prefix]?.open ? "down" : "forward"}
                    label={`${tree()[line().prefix]?.open ? "Collapse" : "Expand"} ${baseName(line().prefix) || bucket()}`}
                    expanded={!!tree()[line().prefix]?.open}
                    tone={chosen() === line().prefix ? "onPrimary" : "muted"}
                    small
                    onPress={() => toggle(line().prefix)}
                  />
                  <PressArea selected={chosen() === line().prefix} onPress={() => chosen.set(line().prefix)} class="h-6 min-w-0 flex-1 flex-row items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-ring">
                    <If when={line().prefix} else={<Icon name="bucket" tone="primary" />}><SystemIcon name="folder" /></If>
                    <Text class={`flex-1 truncate text-sm ${chosen() === line().prefix ? "text-primary-foreground" : "text-foreground"}`}>{line().prefix ? baseName(line().prefix) : (bucket() ?? "")}</Text>
                  </PressArea>
                </View>
              </If>
            )}
          </List>
        </Scroll>
        <If when={folderName() !== null}>
          <View class="flex-row items-center gap-2">
            <View class="flex-1">
              <TextField label="New folder name" autoFocus placeholder={`New folder in ${chosen() || bucket()}`} value={folderName() ?? ""} onChange={(value) => folderName.set(value)} onSubmit={() => void addFolder()} />
            </View>
            <Button label="Create" busy={creating()} onPress={() => void addFolder()} />
          </View>
        </If>
        <Text class={`text-xs ${problem() ? "text-warning" : "text-muted-foreground"}`}>{problem() ?? `Destination: ${bucket()}/${chosen()}`}</Text>
      </View>
    </Dialog>
  );
}
