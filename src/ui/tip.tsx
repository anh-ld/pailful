import { Text, View } from "nsh";

/** The content of a `tooltip`. */
export const Tip = (props: { text: string }) => (
  <View class="max-w-72 rounded-md border border-border bg-popover px-2 py-1 shadow-md">
    <Text class="text-xs text-popover-foreground">{props.text}</Text>
  </View>
);
