import { Text, View, type InputRef, type JSX } from "nsh";
import { Input } from "nsh/base";
import { Icon, type IconName } from "./icon";
import { Tip } from "./tip";

export function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  masked?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  icon?: IconName;
  /** Without a box of its own, for one that sits on glass. */
  bare?: boolean;
  onSubmit?: () => void;
  ref?: (ref: InputRef) => void;
}) {
  return (
    <View class={`h-7 flex-row items-center gap-1.5 px-2 ${props.bare ? "" : `rounded-md border bg-background focus-within:ring-2 focus-within:ring-ring ${props.invalid ? "border-destructive" : "border-input"}`}`}>
      <If when={props.icon}>{(icon) => <Icon name={icon()} tone="muted" />}</If>
      <Input
        ref={props.ref}
        class="flex-1 text-sm text-foreground placeholder:text-muted-foreground"
        accessibilityLabel={props.label}
        value={props.value}
        placeholder={props.placeholder}
        masked={props.masked}
        autoFocus={props.autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={props.onSubmit}
      />
    </View>
  );
}

/** A labeled row of a form, with an optional hint shown while the pointer rests on its icon. */
export function Field(props: { label: string; hint?: string; children: JSX.Element }) {
  return (
    <View class="gap-1">
      <View class="flex-row items-center gap-1">
        <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
        <If when={props.hint}>
          {(hint) => (
            <View accessible accessibilityLabel={hint()} tooltip={<Tip text={hint()} />}>
              <Icon name="info" tone="muted" small />
            </View>
          )}
        </If>
      </View>
      {props.children}
    </View>
  );
}
