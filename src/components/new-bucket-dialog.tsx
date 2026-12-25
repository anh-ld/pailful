import { signal, Text, View } from "nsh";
import { messageOf } from "../lib/format";
import { createBucket } from "../lib/s3";
import * as browser from "../stores/browser";
import { loadBuckets, targetOf } from "../stores/connections";
import { toast } from "../stores/toasts";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, TextField } from "../ui/field";

const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export function NewBucketDialog(props: { connectionId: string; onClose: () => void }) {
  const name = signal("");
  const saving = signal(false);

  const clean = () => name().trim().toLowerCase();
  const problem = () => {
    const value = clean();
    if (!value) return null;
    if (!BUCKET_NAME.test(value)) return "Use 3–63 lowercase letters, numbers, or hyphens.";
    return null;
  };
  const valid = () => !!clean() && !problem();

  const create = async () => {
    if (!valid() || saving()) return;
    saving.set(true);
    try {
      const bucket = clean();
      await createBucket(await targetOf(props.connectionId), bucket);
      await loadBuckets(props.connectionId);
      props.onClose();
      browser.openBucket(props.connectionId, bucket);
      toast.success("Bucket created");
    } catch (error) {
      toast.error(`Couldn't create bucket: ${messageOf(error)}`);
      saving.set(false);
    }
  };

  return (
    <Dialog
      title="New Bucket"
      onClose={props.onClose}
      footer={
        <>
          <Button label="Cancel" disabled={saving()} onPress={props.onClose} />
          <Button label="Create" variant="primary" busy={saving()} disabled={!valid() || saving()} onPress={() => void create()} />
        </>
      }
    >
      <View class="gap-2 px-5">
        <Field label="Bucket name" hint="Must be globally unique on AWS S3 and most cloud providers.">
          <TextField label="Bucket name" autoFocus placeholder="my-new-bucket" value={name()} invalid={!!problem()} onChange={name.set} onSubmit={() => void create()} />
        </Field>
        <If when={problem()}>{(text) => <Text class="text-xs text-destructive">{text()}</Text>}</If>
      </View>
    </Dialog>
  );
}
