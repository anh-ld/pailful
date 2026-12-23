import { View, type JSX } from "nsh";
import { Window } from "nsh/desktop";

/** A macOS dialog window, modal to the main one. Mount it to show it; `onClose` runs when the user dismisses it. */
export function Dialog(props: { title: string; onClose: () => void; width?: "normal" | "wide"; footer?: JSX.Element; children: JSX.Element }) {
  return (
    <Window
      id="dialog"
      kind="dialog"
      parent="main"
      modal
      title={props.title}
      backdrop="window"
      defaultSize={{ width: props.width === "wide" ? 720 : 440, height: 400 }}
      sizeToContent="height"
      closeOnEscape
      onOpenChange={({ open }) => !open && props.onClose()}
    >
      <View class="max-h-[640px] pt-4">
        {props.children}
        <If when={props.footer}>
          <View class="flex-row items-center justify-end gap-2 px-5 py-4">{props.footer}</View>
        </If>
      </View>
    </Window>
  );
}
