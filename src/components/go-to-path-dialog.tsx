import { signal, View } from "nsh";
import { parseS3Path } from "../lib/paths";
import * as browser from "../stores/browser";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, TextField } from "../ui/field";

export function GoToPathDialog(props: { onClose: () => void }) {
  const path = signal(browser.prefix());

  const go = () => {
    const parsed = parseS3Path(path());
    const connectionId = browser.connectionId();
    if (parsed.bucket && connectionId) {
      browser.openBucket(connectionId, parsed.bucket, parsed.prefix);
    } else {
      browser.openPrefix(parsed.prefix);
    }
    props.onClose();
  };

  return (
    <Dialog
      title="Go to Path"
      onClose={props.onClose}
      footer={
        <>
          <Button label="Cancel" onPress={props.onClose} />
          <Button label="Go" variant="primary" onPress={go} />
        </>
      }
    >
      <View class="px-5">
        <Field label="Folder path or s3:// URI" hint="Jump straight to a prefix in the current bucket, or an s3://bucket/prefix/ URI.">
          <TextField
            label="Path"
            autoFocus
            placeholder="folder/subfolder/ or s3://bucket/prefix/"
            value={path()}
            onChange={path.set}
            onSubmit={go}
          />
        </Field>
      </View>
    </Dialog>
  );
}
