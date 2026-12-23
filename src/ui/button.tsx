import { Text } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./icon";
import { Tip } from "./tip";

const VARIANTS = {
  primary: { box: "bg-primary active:opacity-80", text: "text-primary-foreground", icon: "onPrimary" },
  destructive: { box: "bg-destructive active:opacity-80", text: "text-primary-foreground", icon: "onPrimary" },
  secondary: { box: "bg-secondary active:opacity-70", text: "text-secondary-foreground", icon: "default" },
  ghost: { box: "hover:bg-accent active:opacity-70", text: "text-foreground", icon: "default" },
} as const;

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: keyof typeof VARIANTS;
  icon?: IconName;
  disabled?: boolean;
  busy?: boolean;
}) {
  const look = () => VARIANTS[props.variant ?? "secondary"];
  return (
    <BaseButton
      disabled={props.disabled || props.busy}
      busy={props.busy}
      onPress={props.onPress}
      class={`h-7 flex-row items-center justify-center gap-1.5 rounded-full px-3.5 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 ${look().box}`}
    >
      <If when={props.icon}>{(icon) => <Icon name={icon()} tone={look().icon} />}</If>
      <Text class={`text-sm font-medium ${look().text}`}>{props.label}</Text>
    </BaseButton>
  );
}

export function IconButton(props: {
  icon: IconName;
  /** Its name for screen readers and its tooltip. */
  label: string;
  onPress: () => void;
  tone?: IconTone;
  small?: boolean;
  disabled?: boolean;
  expanded?: boolean;
}) {
  return (
    <BaseButton
      accessibilityLabel={props.label}
      tooltip={<Tip text={props.label} />}
      disabled={props.disabled}
      expanded={props.expanded}
      onPress={props.onPress}
      class={`${props.small ? "size-5 rounded-md" : "h-8 w-9 rounded-full"} shrink-0 items-center justify-center hover:bg-accent active:opacity-60 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35`}
    >
      <Icon name={props.icon} tone={props.tone} small={props.small} />
    </BaseButton>
  );
}
