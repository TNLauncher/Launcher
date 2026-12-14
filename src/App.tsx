import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Sidebar } from "@/components/layout/Sidebar";
import { Titlebar } from "@/components/layout/Titlebar";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Loading } from "@/components/ui/Skeleton";
import { ContextMenu } from "@/components/ui/ContextMenu";
import { Toaster } from "@/components/ui/Toast";
import { ForceQuitDialog } from "@/features/home/LaunchDock";
import { ManualDownloadsDialog } from "@/features/modpacks/ManualDownloadsDialog";
import { reloadContent } from "@/features/content/contentQueries";
import { PluginHost } from "@/plugins/PluginHost";
import { PluginPage } from "@/plugins/PluginPage";
import { useLauncher, useLauncherInit } from "@/store/LauncherContext";
import { registerScroller, savedScroll, useRouteKey, useUi, useUiInit } from "@/store/UiContext";
import { viewComponent } from "@/views";
import s from "@/components/layout/Shell.module.css";

const NewInstanceDialog = lazy(() => import("@/features/instances/NewInstanceDialog").then((m) => ({ default: m.NewInstanceDialog })));

function CurrentView({ view }: { view: Parameters<typeof viewComponent>[0] }) {
  const Current = viewComponent(view);
  return <Current />;
}

function NewInstanceModal() {
  const open = useUi((st) => st.newInstanceOpen);
  const close = useUi((st) => st.closeNewInstance);
  if (!open) return null;
  return (
    <Suspense fallback={
      <Dialog open title="New instance" onClose={close} actions={<Button onClick={close}>Cancel</Button>}>
        <Loading>Loading instance form…</Loading>
      </Dialog>
    }>
      <NewInstanceDialog />
    </Suspense>
  );
}

function Shell() {
  useLauncherInit();
  useUiInit();
  useEffect(() => {
    let active = true;
    const unsubscribe = listen<string>("instance-changed", ({ payload }) => {
      if (active) void reloadContent(queryClient, payload);
    });
    void unsubscribe.catch(console.error);
    return () => {
      active = false;
      void unsubscribe.then((stop) => stop(), () => {});
    };
  }, []);
  const view = useUi((st) => st.route.view);
  const key = useRouteKey();
  const [, plugin, page] = view.split(":");
  const main = useRef<HTMLElement>(null);
  // New screens open at the top, Back/Forward land where the screen was left; the scroller itself persists so
  // the old view stays up while the next one loads. Layout effect: the screen paints already at its position.
  useLayoutEffect(() => {
    registerScroller(main.current);
    main.current?.scrollTo(0, savedScroll(key));
    return () => registerScroller(null);
  }, [key]);
  return (
    <>
      <Sidebar />
      <Titlebar />
      <main ref={main} className={s.main} data-view={view}>
        {/* Keyed by view: a crashed screen resets as soon as you navigate away. */}
        <ErrorBoundary key={view}>
          <Suspense fallback={<Loading>Loading page…</Loading>}>
            {page ? <PluginPage key={view} plugin={plugin} page={page} /> : <CurrentView view={view as Parameters<typeof viewComponent>[0]} />}
          </Suspense>
        </ErrorBoundary>
      </main>
      <PluginHost />
      <ContextMenu route={key} />
      <Toaster />
      <ForceQuitDialog />
      <NewInstanceModal />
      <ManualDownloadsDialog />
    </>
  );
}

// Remote catalog data (content sources): cached for the session, refetched only when stale.
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false } } });

export function App() {
  return (
    <ErrorBoundary full onReset={() => useLauncher.setState({ initError: null })}>
      <QueryClientProvider client={queryClient}>
        <Shell />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
