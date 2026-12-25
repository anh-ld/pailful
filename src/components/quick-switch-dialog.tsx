import { computed, Scroll, signal, Text, View } from "nsh";
import { Button as PressArea } from "nsh/base";
import { CONNECTION_COLORS } from "../lib/types";
import * as browser from "../stores/browser";
import { bucketListOf, connections } from "../stores/connections";
import { Dialog } from "../ui/dialog";
import { TextField } from "../ui/field";
import { Icon } from "../ui/icon";

interface SwitchItem {
  id: string;
  label: string;
  subtitle: string;
  icon: "cloud" | "server" | "bucket";
  dotColor?: string;
  open: () => void;
}

export function QuickSwitchDialog(props: { onClose: () => void }) {
  const query = signal("");
  const selectedIndex = signal(0);

  const items = computed<SwitchItem[]>(() => {
    const q = query().trim().toLowerCase();
    const all: SwitchItem[] = [];
    for (const c of connections()) {
      const dotColor = c.color ? CONNECTION_COLORS[c.color].hex : undefined;
      all.push({
        id: `conn:${c.id}`,
        label: c.name,
        subtitle: c.endpoint ? c.endpoint.replace(/^https?:\/\//, "") : c.region,
        icon: c.provider === "custom" ? "server" : "cloud",
        dotColor,
        open: () => browser.openConnection(c.id),
      });
      for (const b of bucketListOf(c.id)) {
        all.push({
          id: `bucket:${c.id}:${b.name}`,
          label: b.name,
          subtitle: c.name,
          icon: "bucket",
          dotColor,
          open: () => browser.openBucket(c.id, b.name),
        });
      }
    }
    if (!q) return all;
    return all.filter((item) => item.label.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q));
  });

  const choose = (item: SwitchItem | undefined) => {
    if (!item) return;
    props.onClose();
    item.open();
  };

  const move = (delta: 1 | -1) => {
    const len = items().length;
    if (!len) return;
    selectedIndex.update((i) => (i + delta + len) % len);
  };

  return (
    <Dialog title="Quick Switch" onClose={props.onClose}>
      <View
        class="gap-3 px-5 pb-4"
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") move(1);
          else if (event.key === "ArrowUp") move(-1);
        }}
      >
        <TextField
          label="Quick Switch"
          icon="search"
          autoFocus
          placeholder="Search connections and buckets…"
          value={query()}
          onChange={(value) => {
            query.set(value);
            selectedIndex.set(0);
          }}
          onSubmit={() => choose(items()[Math.min(selectedIndex(), items().length - 1)])}
        />
        <Scroll class="max-h-72 rounded-md border border-border bg-background" contentClass="p-1">
          <If when={items().length} else={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">No matching connections or buckets.</Text>}>
            <Each of={items()} key={(item) => item.id}>
              {(item, index) => {
                const active = () => index() === Math.min(selectedIndex(), items().length - 1);
                return (
                  <PressArea
                    onPress={() => choose(item())}
                    class={`flex-row items-center gap-2.5 rounded-md px-2.5 py-2 ${active() ? "bg-highlight" : "hover:bg-accent"}`}
                  >
                    <Icon name={item().icon} tone={active() ? "onPrimary" : item().icon === "bucket" ? "primary" : "muted"} />
                    <View class="min-w-0 flex-1">
                      <Text class={`truncate text-sm font-medium ${active() ? "text-primary-foreground" : "text-foreground"}`}>{item().label}</Text>
                      <Text class={`truncate text-xs ${active() ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{item().subtitle}</Text>
                    </View>
                    <If when={item().dotColor}>{(color) => <View class="size-2 shrink-0 rounded-full" style={{ backgroundColor: color() }} />}</If>
                  </PressArea>
                );
              }}
            </Each>
          </If>
        </Scroll>
      </View>
    </Dialog>
  );
}
