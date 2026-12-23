import { Text, View } from "nsh";
import { MenuButton } from "nsh/base";
import { Icon } from "./icon";

/** A pop-up button whose list is the system's own menu. */
export function Select(props: {
  label: string;
  value: string | null;
  items: { value: string; title: string }[];
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const title = () => props.items.find((item) => item.value === props.value)?.title;
  return (
    <MenuButton
      items={props.items.map((item) => ({ id: item.value, label: item.title, checked: item.value === props.value }))}
      accessibilityLabel={props.label}
      onSelect={({ id }) => props.onChange(id)}
      class="rounded-md focus-visible:ring-2 focus-visible:ring-ring"
    >
      <View class="h-7 flex-row items-center justify-between gap-2 rounded-md bg-secondary px-2">
        <Text class="shrink truncate text-sm text-foreground">{title() ?? props.placeholder ?? ""}</Text>
        <Icon name="upDown" tone="muted" small />
      </View>
    </MenuButton>
  );
}
