import { Scroll, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { version } from "../../nsh.json";
import { CONNECTION_COLORS, type Connection } from "../lib/types";
import * as browser from "../stores/browser";
import * as commands from "../stores/commands";
import { bucketListOf, bucketsOf, connections, isBucketPinned, isReadOnly, togglePinBucket } from "../stores/connections";
import { openDialog } from "../stores/dialogs";
import { IconButton } from "../ui/button";
import { Glass } from "../ui/glass";
import { ListRow } from "../ui/list-row";
import type { IconName } from "../ui/icon";

const providerIcon = (connection: Connection): IconName => (connection.provider === "custom" ? "server" : "cloud");

export const showConnectionMenu = (connection: Connection, at?: { x: number; y: number }) =>
  void Menu.popup(
    [
      !connection.readOnly && { label: "New Bucket…", symbol: "plus.rectangle.on.folder", onSelect: () => openDialog({ kind: "newBucket", connectionId: connection.id }) },
      { label: "Edit…", symbol: "pencil", onSelect: () => openDialog({ kind: "connection", connection }) },
      { label: "Test", symbol: "wifi", onSelect: () => void commands.testSaved(connection) },
      { type: "separator" },
      { label: "Delete…", symbol: "trash", destructive: true, onSelect: () => void commands.deleteConnection(connection) },
    ],
    at,
  );

export const showBucketMenu = (connectionId: string, bucket: string, at?: { x: number; y: number }) => {
  const pinned = isBucketPinned(connectionId, bucket);
  const canChange = !isReadOnly(connectionId);
  void Menu.popup(
    [
      { label: pinned ? "Unpin Bucket" : "Pin Bucket", symbol: pinned ? "pin.slash" : "pin", onSelect: () => void togglePinBucket(connectionId, bucket) },
      { label: "Public Address…", symbol: "globe", onSelect: () => openDialog({ kind: "publicAddress", place: { connectionId, bucket, key: "" }, keys: [] }) },
      { label: "Copy s3:// URI", symbol: "text.quote", onSelect: () => void commands.copyS3Uri(bucket) },
      canChange && { label: "Incomplete Uploads…", symbol: "tray.full", onSelect: () => openDialog({ kind: "multipartUploads", connectionId, bucket }) },
      { type: "separator" },
      { label: "Refresh", symbol: "arrow.clockwise", onSelect: browser.refresh },
      canChange && { type: "separator" },
      canChange && { label: "Delete Bucket…", symbol: "trash", destructive: true, onSelect: () => void commands.deleteBucket(connectionId, bucket) },
    ],
    at,
  );
};

function Buckets(props: { connectionId: string }) {
  const buckets = () => bucketsOf(props.connectionId);
  const list = () => bucketListOf(props.connectionId);
  return (
    <View class="gap-px">
      <Each of={list()} key={(item) => item.name}>
        {(item) => (
          <ListRow
            label={item().name}
            icon="bucket"
            indent={1}
            pinned={isBucketPinned(props.connectionId, item().name)}
            selected={browser.bucket() === item().name}
            onPress={() => browser.openBucket(props.connectionId, item().name)}
            onMenu={(at) => showBucketMenu(props.connectionId, item().name, at)}
          />
        )}
      </Each>
      <If when={!list().length && buckets()?.state === "ready"}>
        <Text class="py-1 pl-8 text-xs text-muted-foreground">No buckets found</Text>
      </If>
    </View>
  );
}

export function Sidebar() {
  return (
    <Glass sidebar class="my-2 ml-2 flex-1 overflow-hidden">
      <View class="h-9 flex-row items-center justify-end px-1.5" desktop={{ windowDrag: true }}>
        <IconButton icon="plus" label="New connection" onPress={() => openDialog({ kind: "connection", connection: null })} />
      </View>
      <Scroll class="flex-1" contentClass="gap-px px-2 pt-2 pb-3">
        <Text class="px-2 pt-1 pb-1.5 text-xs font-semibold text-muted-foreground">Connections</Text>
        <Each
          of={connections()}
          key={(item) => item.id}
        >
          {(item) => {
            const isOpen = () => browser.connectionId() === item().id;
            const dotColor = () => (item().color ? CONNECTION_COLORS[item().color!].hex : undefined);
            return (
              <View class="gap-px">
                <ListRow
                  label={item().name}
                  icon={providerIcon(item())}
                  dotColor={dotColor()}
                  selected={isOpen() && !browser.bucket()}
                  busy={isOpen() && !bucketListOf(item().id).length && bucketsOf(item().id)?.state === "loading"}
                  onPress={() => browser.openConnection(item().id)}
                  onMenu={(at) => showConnectionMenu(item(), at)}
                />
                <If when={isOpen()}>
                  <Buckets connectionId={item().id} />
                </If>
              </View>
            );
          }}
        </Each>
        <If when={!connections().length}>
          <Text class="px-2 pt-1 text-sm text-muted-foreground">No connections yet. Click + to add one.</Text>
        </If>
      </Scroll>
      <Text class="px-4 py-2 text-xs text-muted-foreground">v{version}</Text>
    </Glass>
  );
}
