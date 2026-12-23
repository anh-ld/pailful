import { List, Text, View } from "nsh";
import { count } from "../lib/format";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** Confirms a deletion too long for an alert, with every item in a list. */
export function DeleteDialog(props: { names: string[]; onConfirm: () => void; onClose: () => void }) {
  const confirm = () => {
    props.onClose();
    props.onConfirm();
  };
  return (
    <Dialog
      title={`Delete ${count(props.names.length, "item")}?`}
      onClose={props.onClose}
      footer={
        <>
          <Button label="Cancel" onPress={props.onClose} />
          <Button label="Delete" variant="destructive" onPress={confirm} />
        </>
      }
    >
      <View class="gap-3 px-5">
        <List each={props.names} estimatedItemSize={20} class="h-60 rounded-md border border-border bg-background" contentClass="p-2">
          {(name) => <Text class="truncate text-sm text-foreground">{name()}</Text>}
        </List>
        <Text class="text-sm text-muted-foreground">Folders are deleted with everything in them. You can't undo this.</Text>
      </View>
    </Dialog>
  );
}
