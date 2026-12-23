import { signal, View } from "nsh";
import { publicAddress } from "../lib/paths";
import { attempt, copyPublicUrls } from "../stores/commands";
import { publicAddressOf, setPublicAddress } from "../stores/connections";
import type { Location } from "../stores/transfers";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, TextField } from "../ui/field";

export function PublicAddressDialog(props: { place: Location; keys: string[]; onClose: () => void }) {
  const { place, keys } = props;
  const text = signal(publicAddressOf(place.connectionId, place.bucket) ?? "");
  const address = () => publicAddress(text());
  // Without files to copy, an empty address forgets the saved one.
  const isValid = () => !!address() || (!text().trim() && !keys.length);
  const save = () =>
    attempt("Save", async () => {
      if (!isValid()) return;
      await setPublicAddress(place.connectionId, place.bucket, address());
      props.onClose();
      if (keys.length) await copyPublicUrls(place, keys);
    });
  return (
    <Dialog
      title={`Public Address of “${place.bucket}”`}
      onClose={props.onClose}
      footer={
        <>
          <Button label="Cancel" onPress={props.onClose} />
          <Button label={keys.length ? "Save and Copy" : "Save"} variant="primary" disabled={!isValid()} onPress={() => void save()} />
        </>
      }
    >
      <View class="px-5">
        <Field label="Address" hint="Where this bucket is already public, such as its own domain. Pailful only uses it to build links, and doesn't change who can see the bucket.">
          <TextField label="Address" autoFocus value={text()} onChange={text.set} onSubmit={() => void save()} placeholder="https://cdn.example.com" invalid={!!text().trim() && !address()} />
        </Field>
      </View>
    </Dialog>
  );
}
