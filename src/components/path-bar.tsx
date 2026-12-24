import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { count, formatSize } from "../lib/format";
import { totalSize } from "../lib/rows";
import * as browser from "../stores/browser";
import { Icon } from "../ui/icon";
import { SystemIcon } from "../ui/system-icon";

/** Finder's path and status bars in one: each part of the path a way back to it, then what is here or selected. */
export function PathBar() {
  const steps = () => {
    const names = browser.prefix().split("/").slice(0, -1);
    return [
      { name: browser.bucket() ?? "", prefix: "" },
      ...names.map((name, index) => ({ name, prefix: `${names.slice(0, index + 1).join("/")}/` })),
    ];
  };
  const items = () => browser.topLevelKeys().length;
  const status = () => {
    const chosen = browser.selection();
    const size = totalSize(browser.rows(), chosen.size ? chosen : new Set(browser.topLevelKeys()), browser.folderSize);
    return (chosen.size ? `${chosen.size} of ${items()} selected` : count(items(), "item")) + (size === null ? "" : `, ${formatSize(size)}`);
  };
  return (
    <View class="h-7 flex-row items-center border-t border-border">
      <Scroll horizontal class="h-7 min-w-0 flex-1" contentClass="h-7 flex-row items-center gap-0.5 px-3">
        <Each of={steps()} key={(step) => step.prefix}>
          {(step, index) => (
            <View class="flex-row items-center gap-1">
              <If when={index() > 0}>
                <Icon name="forward" tone="muted" small />
              </If>
              <Button
                onPress={() => browser.openPrefix(step().prefix)}
                class="flex-row items-center gap-1 rounded px-1 py-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <If when={index() > 0} else={<Icon name="bucket" tone="primary" small />}>
                  <SystemIcon name="folder" class="size-3.5" />
                </If>
                <Text class="text-xs text-muted-foreground">{step().name}</Text>
              </Button>
            </View>
          )}
        </Each>
      </Scroll>
      <Text class="shrink-0 px-4 text-xs text-muted-foreground">{status()}</Text>
    </View>
  );
}
