import { effect, mount, Notifications, signal, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { Window } from "nsh/desktop";
import { promptForUpdate } from "nsh/updater";
import { BatchHeadersDialog } from "./src/components/batch-headers-dialog";
import { BucketGrid } from "./src/components/bucket-grid";
import { ConnectionDialog } from "./src/components/connection-dialog";
import { CopyDialog } from "./src/components/copy-dialog";
import { DeleteDialog } from "./src/components/delete-dialog";
import { GoToPathDialog } from "./src/components/go-to-path-dialog";
import { InfoDialog } from "./src/components/info-dialog";
import { Inspector } from "./src/components/inspector";
import { guardQuit, keepRunningInDock, setMenuBar } from "./src/components/menus";
import { MultipartUploadsDialog } from "./src/components/multipart-uploads-dialog";
import { NewBucketDialog } from "./src/components/new-bucket-dialog";
import { ObjectTable } from "./src/components/object-table";
import { PathBar } from "./src/components/path-bar";
import { PreviewDialog } from "./src/components/preview-dialog";
import { PublicAddressDialog } from "./src/components/public-address-dialog";
import { QuickSwitchDialog } from "./src/components/quick-switch-dialog";
import { Sidebar } from "./src/components/sidebar";
import { Toasts } from "./src/components/toasts";
import { Toolbar } from "./src/components/toolbar";
import { TransferPanel } from "./src/components/transfer-panel";
import { messageOf } from "./src/lib/format";
import { moveOldSecrets } from "./src/lib/keychain";
import * as browser from "./src/stores/browser";
import { uploadDropped } from "./src/stores/commands";
import { connections, loadConnections } from "./src/stores/connections";
import { closeDialog, dialog, openDialog, type DialogState } from "./src/stores/dialogs";
import { inspectorOpen, inspectorShown, inspectorWidth, restoreLayout, setInspectorWidth, setSidebarWidth, setWindowFocused, sidebarWidth, windowFocused } from "./src/stores/layout";
import { toast } from "./src/stores/toasts";
import { aggregateProgress, clearLeftovers, onBatchSettled } from "./src/stores/transfers";
import { followAccent } from "./src/ui/accent";
import { Button } from "./src/ui/button";
import { EmptyState } from "./src/ui/status";

function ObjectBrowser() {
  const dragging = signal(false);
  return (
    <View
      class="flex-1"
      onFileDragEnter={() => dragging.set(true)}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={({ uris }) => {
        dragging.set(false);
        if (!dialog()) void uploadDropped(uris);
      }}
    >
      <Toolbar />
      <ResizablePanelGroup class="flex-1 overflow-hidden" disabled={!inspectorOpen()} handleClass="bg-transparent" handleAccessibilityLabel="Resize the preview">
        <ResizablePanel minSize={240}>
          <ObjectTable />
        </ResizablePanel>
        {/* Closed, it is 0 wide instead of hidden: a hidden panel can't slide. The line is its own: the handle jumps to its place. */}
        <ResizablePanel
          fixed
          class="overflow-hidden"
          size={inspectorOpen() ? inspectorWidth() : 0}
          minSize={inspectorOpen() ? 200 : 0}
          maxSize={inspectorOpen() ? 480 : 0}
          onResize={({ size }) => inspectorOpen() && setInspectorWidth(size)}
        >
          <If when={inspectorShown()}>
            <View class="flex-1 border-l border-border" style={{ width: inspectorWidth() }}><Inspector /></View>
          </If>
        </ResizablePanel>
      </ResizablePanelGroup>
      <PathBar />
      <If when={dragging()}>
        <View class="absolute inset-0 border-2 border-primary bg-selection pointer-events-none" />
      </If>
    </View>
  );
}

function Content() {
  return (
    <If
      when={browser.connectionId()}
      else={
        <View class="flex-1">
          <View class="h-13" desktop={{ windowDrag: true }} />
          <If
            when={connections().length}
            else={
              <EmptyState title="Welcome to Pailful" description="Connect to AWS S3, Cloudflare R2, Hetzner or any S3-compatible storage.">
                <Button label="New Connection…" variant="primary" onPress={() => openDialog({ kind: "connection", connection: null })} />
              </EmptyState>
            }
          >
            <EmptyState title="Select a connection" description="Choose one in the sidebar to see its buckets." />
          </If>
        </View>
      }
    >
      {(id) => (
        <If when={browser.bucket()} else={<BucketGrid connectionId={id()} />}>
          <ObjectBrowser />
        </If>
      )}
    </If>
  );
}

function renderDialog(state: DialogState) {
  const close = () => closeDialog(state);
  if (state.kind === "connection") return <ConnectionDialog connection={state.connection} onClose={close} />;
  if (state.kind === "delete") return <DeleteDialog names={state.names} onConfirm={state.onConfirm} onClose={close} />;
  if (state.kind === "copy") return <CopyDialog from={state.from} keys={state.keys} move={state.move} onClose={close} />;
  if (state.kind === "publicAddress") return <PublicAddressDialog place={state.place} keys={state.keys} onClose={close} />;
  if (state.kind === "preview") return <PreviewDialog object={state.object} onClose={close} />;
  if (state.kind === "goToPath") return <GoToPathDialog onClose={close} />;
  if (state.kind === "quickSwitch") return <QuickSwitchDialog onClose={close} />;
  if (state.kind === "newBucket") return <NewBucketDialog connectionId={state.connectionId} onClose={close} />;
  if (state.kind === "batchHeaders") return <BatchHeadersDialog place={state.place} keys={state.keys} onClose={close} />;
  if (state.kind === "multipartUploads") return <MultipartUploadsDialog connectionId={state.connectionId} bucket={state.bucket} onClose={close} />;
  return <InfoDialog object={state.object} edit={state.edit} onClose={close} />;
}

function App() {
  return (
    <View class="flex-1">
      <ResizablePanelGroup class="flex-1" handleClass="bg-transparent" handleAccessibilityLabel="Resize the sidebar">
        <ResizablePanel fixed size={sidebarWidth()} minSize={170} maxSize={420} onResize={({ size }) => setSidebarWidth(size)}>
          <Sidebar />
        </ResizablePanel>
        <ResizablePanel minSize={480}>
          <View class="flex-1 border-l border-border bg-background">
            <Content />
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>
      <Each of={[dialog()].filter((state) => state !== null)}>{(state) => renderDialog(state())}</Each>
      {/* One stack, so that messages sit above the transfers and never cover them. */}
      <View class="absolute right-4 bottom-11 gap-2">
        <Toasts />
        <TransferPanel />
      </View>
    </View>
  );
}

async function start() {
  await restoreLayout();
  try {
    await loadConnections();
    void moveOldSecrets(connections().map(({ id }) => id));
    void clearLeftovers().catch(() => {});
    await browser.restorePlace();
  } catch (error) {
    toast.error(`Couldn't read the saved connections: ${messageOf(error)}`);
  }
}

mount(() => {
  effect(followAccent);
  effect(setMenuBar);
  effect(() => {
    Window.get("main")?.set({ progress: aggregateProgress() });
  });
  onBatchSettled(({ failed }) => {
    if (windowFocused()) return;
    Window.get("main")?.requestAttention();
    void Notifications.permission()
      .then((permission) => {
        if (permission !== "granted") return;
        return Notifications.show({
          id: "transfers-complete",
          title: failed ? "Transfers finished with errors" : "Transfers complete",
          body: failed ? `${failed} transfer${failed === 1 ? "" : "s"} failed. Open Pailful to review.` : "All queued transfers have finished.",
        });
      })
      .catch(() => {});
  });
  keepRunningInDock();
  guardQuit();
  void promptForUpdate({ quiet: true });
  void start();
  return (
    <Window
      id="main"
      title="Pailful"
      backdrop="sidebar"
      titleBar={{ style: "hidden", height: 52, controlsOffset: { x: 19, y: 19 } }}
      defaultSize={{ width: 1120, height: 720 }}
      minSize={{ width: 760, height: 460 }}
      restoreBounds
      onFocusChange={({ focused }) => setWindowFocused(focused)}
      closeOnPress={false}
      onClosePress={() => Window.get("main")?.hide()}
    >
      <App />
    </Window>
  );
});
