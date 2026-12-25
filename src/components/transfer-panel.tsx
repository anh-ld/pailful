import { List, Scroll, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { count, formatEta, formatSize, formatSpeed } from "../lib/format";
import { copyLinks, copyPublicUrls, revealInFinder, retry, retryAllFailed } from "../stores/commands";
import { publicAddressOf } from "../stores/connections";
import * as transfers from "../stores/transfers";
import type { Transfer } from "../stores/transfers";
import { Button, IconButton } from "../ui/button";
import { Glass } from "../ui/glass";
import { Icon, type IconName } from "../ui/icon";
import { Spinner } from "../ui/status";
import { Tip } from "../ui/tip";

const KIND_ICONS: Record<Transfer["kind"], IconName> = { upload: "upload", download: "download", copy: "copy", delete: "trash" };
const LABELS = { queued: "Waiting", running: "Starting…", done: "Done", failed: "Failed", cancelled: "Cancelled" };

function TransferRow(props: { transfer: Transfer }) {
  // A row is reused for another transfer as the list scrolls.
  const transfer = () => props.transfer;
  const state = () => transfer().state();
  const isActive = () => state().status === "queued" || state().status === "running";
  const amount = (value: number) => (transfer().kind === "delete" ? count(value, "item") : formatSize(value));
  const percent = () => Math.min(100, Math.round((state().loaded / state().total) * 100));
  const showsBar = () => state().status === "running" && state().total > 0;
  const speedText = () => {
    const { rate, loaded, total } = state();
    if (transfer().kind === "delete" || rate <= 0) return "";
    const eta = total > loaded ? formatEta((total - loaded) / rate) : "";
    return ` · ${formatSpeed(rate)}${eta ? ` · ${eta} left` : ""}`;
  };
  return (
    <View class="gap-1 border-b border-border px-3 py-2">
      <View class="flex-row items-center gap-2">
        <Icon name={KIND_ICONS[transfer().kind]} tone="muted" />
        <Text class="min-w-0 flex-1 truncate text-sm text-foreground" tooltip={<Tip text={transfer().subtitle} />}>{transfer().name}</Text>
        <If when={state().status === "running"}><Spinner /></If>
        <If when={transfer().kind === "upload" && state().status === "done" ? transfer().to : null}>
          {(to) => {
            const isPublic = () => !!publicAddressOf(to().connectionId, to().bucket);
            return <IconButton icon="link" label={isPublic() ? "Copy public URL" : "Copy link"} small onPress={() => void (isPublic() ? copyPublicUrls : copyLinks)(to(), [to().key])} />;
          }}
        </If>
        <If when={transfer().kind === "download" && state().status === "done" ? transfer().localPath : null}>
          {(path) => <IconButton icon="folder" label="Reveal in Finder" small onPress={() => void revealInFinder(path())} />}
        </If>
        <If when={state().status === "done"}><Icon name="check" tone="success" /></If>
        <If when={state().status === "failed"}><Icon name="warning" tone="destructive" /></If>
        <If when={!isActive() && state().status !== "done"}>
          <IconButton icon="retry" label="Retry" small onPress={() => void retry(transfer().id)} />
        </If>
        <IconButton
          icon="close"
          label={isActive() ? "Cancel" : "Remove"}
          small
          onPress={() => (isActive() ? transfers.cancelTransfer : transfers.removeTransfer)(transfer().id)}
        />
      </View>
      <Text class="truncate text-xs text-muted-foreground">{transfer().subtitle}</Text>
      <If
        when={showsBar()}
        else={
          <Text class={`text-xs ${state().status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
            {state().error ?? `${LABELS[state().status]}${state().total ? ` · ${amount(state().total)}` : ""}`}
          </Text>
        }
      >
        <View class="flex-row items-center gap-2">
          <Progress value={percent()} accessibilityLabel={transfer().name} class="flex-1" trackClass="h-1 rounded-full bg-accent" indicatorClass="h-1 rounded-full bg-primary" />
          <Text class="text-xs text-muted-foreground">{amount(state().loaded)} of {amount(state().total)} · {percent()}%{speedText()}</Text>
        </View>
      </If>
    </View>
  );
}

export function TransferPanel() {
  const status = () => (transfers.activeCount() ? `${transfers.activeCount()} running` : `${transfers.transfers().length} total`);
  return (
    <If when={transfers.transfers().length}>
      <Glass class="w-[360px] overflow-hidden shadow-lg">
        <View class="h-9 flex-row items-center gap-2 px-3">
          <Text class="text-sm font-semibold text-foreground">Transfers</Text>
          <Text class="text-xs text-muted-foreground">{status()}</Text>
          <If when={transfers.failedCount()}>
            {(failed) => <Text class="text-xs text-destructive">{failed()} failed</Text>}
          </If>
          <View class="flex-1" />
          <IconButton
            icon={transfers.panelOpen() ? "down" : "up"}
            label={transfers.panelOpen() ? "Hide transfers" : "Show transfers"}
            expanded={transfers.panelOpen()}
            small
            onPress={() => transfers.setPanelOpen(!transfers.panelOpen())}
          />
        </View>
        <If when={transfers.panelOpen()}>
          <Scroll class="max-h-72 border-t border-border">
            <List viewport="parent" estimatedItemSize={64} each={transfers.transfers()} keyExtractor={(transfer) => transfer.id}>{(transfer) => <TransferRow transfer={transfer()} />}</List>
          </Scroll>
          <View class="flex-row items-center justify-end gap-1 p-2">
            <If when={transfers.activeCount() > 0}>
              <Button label="Cancel All" variant="ghost" onPress={transfers.cancelAll} />
            </If>
            <If when={transfers.failedCount() > 0}>
              <Button label="Retry Failed" variant="ghost" onPress={() => void retryAllFailed()} />
            </If>
            <If when={transfers.hasFinished()}>
              <Button label="Clear Finished" variant="ghost" onPress={transfers.clearFinished} />
            </If>
          </View>
        </If>
      </Glass>
    </If>
  );
}
