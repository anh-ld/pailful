import { Text, View } from "nsh";
import { Toast } from "nsh/base";
import { dismissToast, toasts } from "../stores/toasts";
import { IconButton } from "../ui/button";
import { Glass } from "../ui/glass";
import { Icon } from "../ui/icon";

const LOOK = { success: ["check", "success"], error: ["warning", "destructive"], info: ["info", "primary"] } as const;

export function Toasts() {
  return (
    <View class="absolute top-[88px] right-4 w-[340px] gap-2">
      <Each of={toasts()} key={(item) => item.id}>
        {(item) => (
          <Toast
            transitionStatus="present"
            role={item().tone === "error" ? "alert" : "status"}
            accessibilityLabel={item().text}
            onDismissRequest={() => dismissToast(item().id)}
            class="rounded-2xl"
          >
            <Glass class="flex-row items-start gap-2 p-3 shadow-lg" radius={16}>
              <Icon name={LOOK[item().tone][0]} tone={LOOK[item().tone][1]} />
              <Text class="select-text min-w-0 flex-1 text-sm text-foreground">{item().text}</Text>
              <IconButton icon="close" label="Dismiss" tone="muted" small onPress={() => dismissToast(item().id)} />
            </Glass>
          </Toast>
        )}
      </Each>
    </View>
  );
}
