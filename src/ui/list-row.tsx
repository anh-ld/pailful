import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { windowFocused } from "../stores/layout";
import { Icon, type IconName } from "./icon";
import { Spinner } from "./status";

/** A row of Finder's sidebar (NSOutlineView). */
export function ListRow(props: {
  label: string;
  icon: IconName;
  selected?: boolean;
  indent?: number;
  /** Optional disclosure chevron on the left. */
  chevron?: "open" | "closed";
  onToggle?: () => void;
  /** Optional macOS-style color tag dot shown at the end of the row. */
  dotColor?: string;
  /** Shows a small pin badge at the end of the row. */
  pinned?: boolean;
  /** Shows a subtle lock icon for read-only connections. */
  locked?: boolean;
  /** Optional subtle count/label on the right. */
  badge?: string;
  /** Its content is loading. */
  busy?: boolean;
  onPress: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
}) {
  const iconTone = () => (windowFocused() ? "primary" : "muted");
  return (
    <Button
      selected={props.selected}
      onPress={props.onPress}
      onContextMenu={(event) => props.onMenu?.(event.pagePosition)}
      class={`h-7 flex-row items-center gap-1.5 rounded-[7px] pr-2 focus-visible:ring-2 focus-visible:ring-ring ${
        props.selected
          ? `bg-sidebar-selection ${windowFocused() ? "" : "opacity-75"}`
          : "active:bg-sidebar-selection/60"
      }`}
      style={{ paddingLeft: 6 + (props.indent ?? 0) * 16 }}
    >
      <If when={props.chevron} else={<If when={!props.indent}><View class="w-3.5 shrink-0" /></If>}>
        {(state) => (
          <View
            class="size-3.5 shrink-0 items-center justify-center rounded opacity-65 hover:opacity-100"
            onTouchStart={(event) => {
              if (!props.onToggle) return;
              event.stopPropagation();
              props.onToggle();
            }}
          >
            <Icon name={state() === "open" ? "down" : "forward"} tone="muted" small />
          </View>
        )}
      </If>
      <Icon name={props.icon} tone={iconTone()} sidebar />
      <Text class={`flex-1 truncate text-sm ${props.selected ? "font-medium text-foreground" : "text-foreground"}`}>{props.label}</Text>
      <If when={props.locked}><Icon name="lock" tone="muted" small /></If>
      <If when={props.pinned}><Icon name="pin" tone="muted" small /></If>
      <If when={props.dotColor}>{(color) => <View class="size-2 shrink-0 rounded-full" style={{ backgroundColor: color() }} />}</If>
      <If when={props.badge}>{(text) => <Text class="text-[11px] text-muted-foreground">{text()}</Text>}</If>
      <If when={props.busy}><Spinner small /></If>
    </Button>
  );
}
