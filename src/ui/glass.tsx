import { View, type JSX } from "nsh";

/** A piece of the system's Liquid Glass; before macOS 26 the system blur stands in for it. */
export function Glass(props: { class?: string; radius?: number; sidebar?: boolean; children: JSX.Element }) {
  return (
    <View
      class={`border border-glass-edge ${props.sidebar ? "bg-glass-sidebar" : "bg-glass-control"} ${props.class ?? ""}`}
      style={{
        glassEffect: "regular",
        backdropFilter: "blur(20px)",
        borderRadius: props.radius ?? (props.sidebar ? 15 : 18),
        boxShadow: props.sidebar ? "0 1px 8px rgb(0 0 0 / 7%)" : "0 2px 14px rgb(0 0 0 / 9%)",
      }}
    >
      {props.children}
    </View>
  );
}
