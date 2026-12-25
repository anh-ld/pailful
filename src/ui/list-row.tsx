import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "./icon";
import { Spinner } from "./status";

/** A row of Finder's sidebar. */
export function ListRow(props: {
  label: string;
  icon: IconName;
  selected?: boolean;
  indent?: number;
  /** Optional macOS-style color tag dot shown at the end of the row. */
  dotColor?: string;
  /** Shows a small pin badge at the end of the row. */
  pinned?: boolean;
  /** Its content is loading. */
  busy?: boolean;
  onPress: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
}) {
  return (
    <Button
      selected={props.selected}
      onPress={props.onPress}
      onContextMenu={(event) => props.onMenu?.(event.pagePosition)}
      class={`h-8 flex-row items-center gap-2 rounded-lg pr-2 focus-visible:ring-2 focus-visible:ring-ring ${props.selected ? "bg-sidebar-selection" : ""}`}
      style={{ paddingLeft: 9 + (props.indent ?? 0) * 14 }}
    >
      <Icon name={props.icon} tone={props.selected ? "primary" : "default"} />
      <Text class={`flex-1 truncate text-sm ${props.selected ? "font-medium text-primary" : "text-foreground"}`}>{props.label}</Text>
      <If when={props.pinned}><Icon name="pin" tone="muted" small /></If>
      <If when={props.dotColor}>{(color) => <View class="size-2 shrink-0 rounded-full" style={{ backgroundColor: color() }} />}</If>
      <If when={props.busy}><Spinner small /></If>
    </Button>
  );
}
