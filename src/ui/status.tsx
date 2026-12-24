import { Text, View, type JSX } from "nsh";
import { Icon } from "./icon";

export const Spinner = (props: { small?: boolean }) => (
  <View class={`${props.small ? "size-3.5" : "size-[17px]"} animate-spin`} accessible role="progressbar" accessibilityLabel="Loading">
    <Icon name="spinner" tone="muted" small={props.small} />
  </View>
);

export function EmptyState(props: { title: string; description?: string; children?: JSX.Element }) {
  return (
    <View class="flex-1 items-center justify-center gap-1.5 p-6">
      <Text class="text-center text-base font-semibold text-foreground">{props.title}</Text>
      <If when={props.description}>
        {(description) => <Text class="max-w-[420px] text-center text-sm text-muted-foreground">{description()}</Text>}
      </If>
      <If when={props.children}>
        <View class="flex-row gap-2 pt-2">{props.children}</View>
      </If>
    </View>
  );
}
