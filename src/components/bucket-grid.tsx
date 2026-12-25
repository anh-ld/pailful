import { Scroll, signal, Text, View } from "nsh";
import { friendlyConnectionError } from "../lib/connection-errors";
import { count, relativeDate } from "../lib/format";
import { CONNECTION_COLORS } from "../lib/types";
import * as browser from "../stores/browser";
import { bucketListOf, bucketsOf, connectionById, isBucketPinned, publicAddressOf } from "../stores/connections";
import { openDialog } from "../stores/dialogs";
import { windowFocused } from "../stores/layout";
import { Button, IconButton } from "../ui/button";
import { Glass } from "../ui/glass";
import { Icon } from "../ui/icon";
import { EmptyState, Spinner } from "../ui/status";
import { Tip } from "../ui/tip";
import { PROVIDERS } from "./connection-dialog";
import { showBucketMenu, showConnectionMenu } from "./sidebar";

/** The buckets of the open connection, and where a failure to list them is explained. */
export function BucketGrid(props: { connectionId: string }) {
  const connection = () => connectionById(props.connectionId);
  const chosen = signal<string | null>(null);
  const buckets = () => bucketsOf(props.connectionId);
  const list = () => bucketListOf(props.connectionId);
  const failure = () => {
    const current = buckets();
    return current?.state === "failed" ? friendlyConnectionError(new Error(current.error), !!connection()?.bucketFilter) : null;
  };
  /** Where the bucket is served: its own address, or else the provider's. */
  const addressOf = (bucket: string) =>
    (publicAddressOf(props.connectionId, bucket) ?? connection()?.endpoint ?? `s3.${connection()?.region}.amazonaws.com`).replace(/^https?:\/\//, "");
  const labelsOf = (bucket: string) =>
    [
      isBucketPinned(props.connectionId, bucket) && "Pinned",
      PROVIDERS.find((provider) => provider.value === connection()?.provider)?.title,
      publicAddressOf(props.connectionId, bucket) && "Public",
      connection()?.readOnly && "Read-only",
    ].filter((label) => !!label) as string[];
  const dotColor = () => (connection()?.color ? CONNECTION_COLORS[connection()!.color!].hex : undefined);
  return (
    <View class="flex-1">
      <View class="h-13 flex-row items-center gap-2 px-4" desktop={{ windowDrag: true }}>
        <If when={dotColor()}>{(color) => <View class="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color() }} />}</If>
        <Text class="shrink truncate text-base font-semibold text-foreground">{connection()?.name ?? ""}</Text>
        <Text class="text-sm text-muted-foreground">{buckets()?.state === "ready" ? count(list().length, "bucket") : ""}</Text>
        <View class="flex-1" />
        <Glass class="h-9 flex-row items-center px-0.5">
          <IconButton icon="plus" label="New bucket" disabled={!!connection()?.readOnly} onPress={() => openDialog({ kind: "newBucket", connectionId: props.connectionId })} />
          <IconButton icon="refresh" label="Refresh (⌘R)" onPress={browser.refresh} />
          <IconButton icon="more" label="Connection actions" onPress={() => showConnectionMenu(connection()!)} />
        </Glass>
      </View>
      <If when={failure()}>
        {(message) => (
          <EmptyState title="Couldn't load buckets" description={message()}>
            <Button label="Edit Connection…" onPress={() => openDialog({ kind: "connection", connection: connection() ?? null })} />
            <Button label="Try Again" variant="primary" onPress={browser.refresh} />
          </EmptyState>
        )}
      </If>
      <If when={!list().length && buckets()?.state === "loading"}>
        <View class="flex-1 items-center justify-center"><Spinner /></View>
      </If>
      <If when={!list().length && buckets()?.state === "ready"}>
        <EmptyState title="No buckets" description="This account has no buckets, or its key can't see them.">
          <Button label="Edit Connection…" onPress={() => openDialog({ kind: "connection", connection: connection() ?? null })} />
        </EmptyState>
      </If>
      <If when={list().length}>
        <Scroll class="flex-1" contentClass="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 px-5 py-3">
          <Each of={list()} key={(item) => item.name}>
            {(item) => {
              const isChosen = () => chosen() === item().name;
              return (
                <View
                  accessible
                  role="button"
                  accessibilityLabel={item().name}
                  accessibilityState={{ selected: isChosen() }}
                  tooltip={<Tip text={item().name} />}
                  // One click selects and two open, as in Finder; the keyboard opens at once.
                  onPress={({ clickCount }) => (clickCount === 1 ? chosen.set(item().name) : browser.openBucket(props.connectionId, item().name))}
                  onContextMenu={(event) => showBucketMenu(props.connectionId, item().name, event.pagePosition)}
                  class={`h-35 rounded-2xl border-2 bg-muted px-3.5 py-2.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring ${!isChosen() ? "border-transparent" : windowFocused() ? "border-primary" : "border-input"}`}
                >
                  <View class="flex-row items-center gap-3">
                    <View class="size-10 items-center justify-center rounded-full bg-primary/15"><Icon name="bucket" tone="primary" large /></View>
                    <View class="flex-1">
                      <Text class="truncate text-base font-semibold text-foreground">{item().name}</Text>
                      <Text class="truncate font-mono text-xs text-muted-foreground">{addressOf(item().name)}</Text>
                    </View>
                  </View>
                  <Text class="mt-2.5 truncate text-sm text-muted-foreground">{item().createdAt ? `Created ${relativeDate(item().createdAt)}` : ""}</Text>
                  <View class="flex-1" />
                  <View class="flex-row gap-1.5">
                    <Each of={labelsOf(item().name)} key={(label) => label}>
                      {(label) => <Text class="shrink truncate rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{label()}</Text>}
                    </Each>
                  </View>
                </View>
              );
            }}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
