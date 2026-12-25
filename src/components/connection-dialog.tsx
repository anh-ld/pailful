import { Scroll, signal, Text, View } from "nsh";
import { Button as PressArea, Switch } from "nsh/base";
import { friendlyConnectionError } from "../lib/connection-errors";
import { count } from "../lib/format";
import { withScheme } from "../lib/paths";
import { CONNECTION_COLORS, type Connection, type ConnectionColor, type Provider } from "../lib/types";
import * as browser from "../stores/browser";
import { saveConnection, targetOf, testConnection, type ConnectionInput } from "../stores/connections";
import { toast } from "../stores/toasts";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, TextField } from "../ui/field";
import { Icon } from "../ui/icon";
import { Select } from "../ui/select";

export const PROVIDERS: { value: Provider; title: string }[] = [
  { value: "aws", title: "AWS S3" },
  { value: "r2", title: "Cloudflare R2" },
  { value: "b2", title: "Backblaze B2" },
  { value: "spaces", title: "DigitalOcean Spaces" },
  { value: "hetzner", title: "Hetzner Object Storage" },
  { value: "wasabi", title: "Wasabi" },
  { value: "tigris", title: "Tigris" },
  { value: "scaleway", title: "Scaleway Object Storage" },
  { value: "minio", title: "MinIO" },
  { value: "custom", title: "S3-Compatible" },
];
const DEFAULT_REGION: Record<Provider, string> = {
  aws: "us-east-1",
  r2: "auto",
  b2: "us-west-004",
  spaces: "nyc3",
  hetzner: "us-east-1",
  wasabi: "us-east-1",
  tigris: "auto",
  scaleway: "fr-par",
  minio: "us-east-1",
  custom: "us-east-1",
};
const ENDPOINT_EXAMPLE: Record<Provider, string> = {
  aws: "",
  r2: "https://<account>.r2.cloudflarestorage.com",
  b2: "https://s3.us-west-004.backblazeb2.com",
  spaces: "https://nyc3.digitaloceanspaces.com",
  hetzner: "https://fsn1.your-objectstorage.com",
  wasabi: "https://s3.us-east-1.wasabisys.com",
  tigris: "https://fly.storage.tigris.dev",
  scaleway: "https://s3.fr-par.scw.cloud",
  minio: "http://127.0.0.1:9000",
  custom: "https://s3.example.com",
};
const r2Endpoint = (account: string) => `https://${account}.r2.cloudflarestorage.com`;

export function ConnectionDialog(props: { connection: Connection | null; onClose: () => void }) {
  const existing = props.connection;
  const form = signal({
    name: existing?.name ?? "",
    provider: existing?.provider ?? ("aws" as Provider),
    region: existing?.region ?? "us-east-1",
    endpoint: existing?.endpoint ?? "",
    accessKeyId: existing?.accessKeyId ?? "",
    secret: "",
    bucketFilter: existing?.bucketFilter ?? "",
    readOnly: existing?.readOnly ?? false,
    pathStyle: existing?.pathStyle ?? true,
    color: (existing?.color ?? null) as ConnectionColor | null,
  });
  const account = signal(/^https:\/\/([^.]+)\.r2\./.exec(existing?.endpoint ?? "")?.[1] ?? "");
  const busy = signal<"test" | "save" | null>(null);

  const change = (part: Partial<ReturnType<typeof form>>) => form.update((all) => ({ ...all, ...part }));
  const set = (key: keyof ReturnType<typeof form>) => (value: string) => change({ [key]: value });
  const changeProvider = (value: string) => {
    const provider = value as Provider;
    change({ provider, region: DEFAULT_REGION[provider] });
    if (provider === "r2" && account().trim()) change({ endpoint: r2Endpoint(account().trim()) });
  };
  const changeAccount = (value: string) => {
    account.set(value);
    if (value.trim()) change({ endpoint: r2Endpoint(value.trim()) });
  };

  const needsEndpoint = () => form().provider !== "aws";
  const isValid = () => {
    const { name, region, accessKeyId, secret, endpoint } = form();
    return !!(name.trim() && region.trim() && accessKeyId.trim() && (existing || secret.trim()) && (!needsEndpoint() || endpoint.trim()));
  };
  const input = (): ConnectionInput => {
    const { name, provider, region, endpoint, accessKeyId, secret, bucketFilter, readOnly, pathStyle, color } = form();
    return {
      name: name.trim(),
      provider,
      region: provider === "hetzner" ? "us-east-1" : region.trim(),
      endpoint: needsEndpoint() ? endpoint.trim() && withScheme(endpoint.trim()).replace(/\/+$/, "") : null,
      accessKeyId: accessKeyId.trim(),
      secret: secret.trim(),
      bucketFilter: bucketFilter.trim() || null,
      readOnly,
      pathStyle,
      color,
    };
  };
  const explain = (error: unknown) => friendlyConnectionError(error, !!form().bucketFilter.trim());

  const test = async () => {
    const values = input();
    if (!values.accessKeyId || (!values.secret && !existing)) {
      return toast.error("Enter the Access Key ID and Secret Access Key to test.");
    }
    busy.set("test");
    try {
      const secret = values.secret || (await targetOf(existing!.id)).secret;
      toast.success(`Found ${count(await testConnection({ ...values, secret, id: "test" }), "bucket")}`);
    } catch (error) {
      toast.error(`Test failed: ${explain(error)}`);
    } finally {
      busy.set(null);
    }
  };
  const save = async () => {
    if (!isValid() || busy()) return;
    busy.set("save");
    try {
      const { id } = await saveConnection(input(), existing?.id);
      toast.success(existing ? "Connection updated" : "Connection added");
      props.onClose();
      if (!existing) browser.openConnection(id);
      else if (browser.connectionId() === id) browser.refresh();
    } catch (error) {
      toast.error(`Couldn't save the connection: ${explain(error)}`);
      busy.set(null);
    }
  };

  return (
    <Dialog
      title={existing ? "Edit Connection" : "New Connection"}
      onClose={props.onClose}
      footer={
        <>
          <Button label="Test" busy={busy() === "test"} disabled={!!busy()} onPress={() => void test()} />
          <View class="flex-1" />
          <Button label="Cancel" disabled={!!busy()} onPress={props.onClose} />
          <Button label={existing ? "Save" : "Add"} variant="primary" busy={busy() === "save"} disabled={!isValid() || !!busy()} onPress={() => void save()} />
        </>
      }
    >
      <Scroll class="shrink" contentClass="gap-3 px-5 py-1">
        <Field label="Name">
          <TextField label="Name" autoFocus value={form().name} onChange={set("name")} onSubmit={() => void save()} placeholder="My S3 bucket" />
        </Field>
        <Field label="Provider">
          <Select label="Provider" items={PROVIDERS} value={form().provider} onChange={changeProvider} />
        </Field>
        <If when={form().provider !== "hetzner"}>
          <Field label="Region">
            <TextField label="Region" value={form().region} onChange={set("region")} onSubmit={() => void save()} placeholder="us-east-1" />
          </Field>
        </If>
        <If when={form().provider === "r2"}>
          <Field label="Account ID">
            <TextField label="Account ID" value={account()} onChange={changeAccount} placeholder="abcdef1234567890abcdef1234567890" />
          </Field>
        </If>
        <If when={needsEndpoint()}>
          <Field label={form().provider === "r2" ? "Endpoint (filled in from the Account ID)" : "Endpoint"}>
            <TextField label="Endpoint" value={form().endpoint} onChange={set("endpoint")} onSubmit={() => void save()} placeholder={ENDPOINT_EXAMPLE[form().provider]} />
          </Field>
        </If>
        <Field label="Access Key ID" hint="Saved with the other connection details in Pailful's folder in your Library. The secret key is not stored there.">
          <TextField label="Access Key ID" value={form().accessKeyId} onChange={set("accessKeyId")} onSubmit={() => void save()} placeholder="AKIAIOSFODNN7EXAMPLE" />
        </Field>
        <Field label="Secret Access Key" hint="Stored in the macOS Keychain, never in a plain text file. Used only to sign requests to your endpoint.">
          <TextField
            label="Secret Access Key"
            masked
            value={form().secret}
            onChange={set("secret")}
            onSubmit={() => void save()}
            placeholder={existing ? "•••••••• saved · type to replace" : "••••••••"}
          />
        </Field>
        <If when={needsEndpoint() && /^http:\/\//i.test(form().endpoint.trim())}>
          <View class="flex-row gap-1.5">
            <Icon name="warning" tone="warning" />
            <Text class="flex-1 text-xs text-warning">Files travel unencrypted over http://. Only use it on a network you trust.</Text>
          </View>
        </If>
        <Field
          label="Buckets (optional)"
          hint="For keys limited to certain buckets, such as a scoped R2 token. Enter the bucket names, separated by commas or spaces. Leave it empty to list every bucket."
        >
          <TextField label="Buckets" value={form().bucketFilter} onChange={set("bucketFilter")} onSubmit={() => void save()} placeholder="my-bucket, another-bucket" />
        </Field>
        <Field label="Color Tag (optional)" hint="Helps distinguish production, staging, and personal connections in the sidebar.">
          <View class="flex-row items-center gap-2 pt-0.5">
            <PressArea
              accessibilityLabel="No color"
              onPress={() => change({ color: null })}
              class={`size-5 items-center justify-center rounded-full border ${!form().color ? "border-primary bg-muted" : "border-border bg-background"}`}
            >
              <Text class="text-xs text-muted-foreground">×</Text>
            </PressArea>
            <Each of={Object.entries(CONNECTION_COLORS) as [ConnectionColor, { label: string; hex: string }][]} key={([key]) => key}>
              {(entry) => (
                <PressArea
                  accessibilityLabel={entry()[1].label}
                  onPress={() => change({ color: entry()[0] })}
                  class={`size-5 items-center justify-center rounded-full ${form().color === entry()[0] ? "ring-2 ring-primary ring-offset-1" : ""}`}
                  style={{ backgroundColor: entry()[1].hex }}
                />
              )}
            </Each>
          </View>
        </Field>
        <If when={needsEndpoint()}>
          <Switch
            checked={form().pathStyle}
            onChange={({ checked }) => change({ pathStyle: checked })}
            class="flex-row items-center gap-2 pt-1 pb-1"
            trackClass="w-[34px] rounded-full bg-input p-0.5 transition-colors checked:bg-primary"
            thumbClass="size-4 rounded-full bg-white shadow-sm transition-transform checked:translate-x-[14px]"
          >
            <View class="flex-1">
              <Text class="text-sm text-foreground">Path-style URLs</Text>
              <Text class="text-xs text-muted-foreground">Use endpoint/bucket/key instead of bucket.endpoint/key.</Text>
            </View>
          </Switch>
        </If>
        <Switch
          checked={form().readOnly}
          onChange={({ checked }) => change({ readOnly: checked })}
          class="flex-row items-center gap-2 pt-1 pb-2"
          trackClass="w-[34px] rounded-full bg-input p-0.5 transition-colors checked:bg-primary"
          thumbClass="size-4 rounded-full bg-white shadow-sm transition-transform checked:translate-x-[14px]"
        >
          <View class="flex-1">
            <Text class="text-sm text-foreground">Read-only</Text>
            <Text class="text-xs text-muted-foreground">Blocks uploads, renames, moves, deletes and other changes.</Text>
          </View>
        </Switch>
      </Scroll>
    </Dialog>
  );
}
