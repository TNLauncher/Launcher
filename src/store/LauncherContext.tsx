import { replaceEqualDeep } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { launcher } from "@/api/launcher";
import { BackendError } from "@/api/ipc";
import { toast } from "@/components/ui/Toast";
import { broadcast } from "@/plugins/bridge";
import { gameLogs } from "./gameLogs";
import { useUi } from "./UiContext";
import { imports, type PackHit, type PendingImport } from "./imports";
import { sources, type Version } from "@/api/sources";
import { advance, errorMessage, launchStages, recency, type LaunchProgress } from "@/lib/format";
import type { ImportProgress, Instance, InstanceSettings, Settings, Snapshot } from "@/types";

export type Progress = LaunchProgress;

export interface LaunchError {
  id: string;
  world?: string;
  message: string;
}

export interface LauncherState {
  snapshot: Snapshot | null;
  initError: unknown;
  selectedId: string;
  /** Id of the instance installing/starting; its progress is in `useProgress()`. */
  busyId: string | null;
  quitId: string | null;
  progress: Progress | null;
  error: LaunchError | null;
  select(id: string): void;
  refresh(): Promise<void>;
  /** `world`: a `saves/` folder to open straight away. */
  launch(id: string, world?: string): Promise<void>;
  clearError(): void;
  saveSettings(settings: Settings): Promise<void>;
  saveInstanceSettings(id: string, settings: InstanceSettings): Promise<void>;
  isRunning(id: string): boolean;
  /** Starts a background install (state in `@/store/imports`); a pack already installing is ignored. */
  startImport(source: string, pack: PackHit, version?: Version): void;
  /** Same for a modpack archive on disk; keyed by its path. */
  startFileImport(path: string): void;
}

const STARTING: Progress = { stage: "resolving", done: 0, total: 0, overall: 0, step: -1 };
const SELECTED_KEY = "selected";

function readSelected(): string {
  try {
    return localStorage.getItem(SELECTED_KEY) ?? "";
  } catch {
    return "";
  }
}

let frame = 0;
let refreshRevision = 0;
let refreshing: Promise<void> | undefined;
let settingsWrite = Promise.resolve();

function writeSettings(write: () => Promise<void>) {
  refreshRevision++;
  const result = settingsWrite.then(write);
  settingsWrite = result.catch(() => {});
  return result.catch((error) => {
    void useLauncher.getState().refresh().catch(() => {});
    throw error;
  });
}

export const useLauncher = create<LauncherState>((set, get) => ({
  snapshot: null,
  initError: null,
  selectedId: readSelected(),
  busyId: null,
  quitId: null,
  progress: null,
  error: null,

  refresh: () => {
    refreshRevision++;
    // A refresh requested during a read needs a fresh snapshot after that read completes.
    return refreshing ??= Promise.resolve().then(async () => {
      try {
        for (;;) {
          const revision = refreshRevision;
          await settingsWrite;
          if (revision !== refreshRevision) continue;
          try {
            const next = await launcher.getState();
            if (revision !== refreshRevision) continue;
            const previous = get().snapshot;
            if (previous) {
              const byId = new Map(previous.instances.map((instance) => [instance.id, instance]));
              next.instances = next.instances.map((instance) => replaceEqualDeep(byId.get(instance.id), instance));
            }
            gameLogs.retain(new Set(next.instances.map((instance) => instance.id)));
            const snapshot = replaceEqualDeep(previous, next);
            if (snapshot !== previous || get().initError !== null) set({ snapshot, initError: null });
          } catch (error) {
            if (revision !== refreshRevision) continue;
            throw error;
          }
          if (revision === refreshRevision) return;
        }
      } finally {
        refreshing = undefined;
      }
    });
  },

  select: (id: string) => {
    set({ selectedId: id });
    try {
      localStorage.setItem(SELECTED_KEY, id);
    } catch {
      /* storage unavailable: selection just won't persist */
    }
  },

  launch: async (id: string, world?: string) => {
    const { snapshot, busyId, isRunning, select, refresh } = get();
    const instance = snapshot?.instances.find((i) => i.id === id);
    if (!instance || busyId !== null || isRunning(id)) return;
    select(id);
    if (!snapshot?.account) {
      useUi.getState().navigate("profiles", { play: { id, world } });
      return;
    }
    set({ error: null, busyId: id, progress: STARTING });
    broadcast("game-launching", { instanceId: id });
    gameLogs.reset(id);
    // Backend reports every downloaded file (thousands for assets): commit at most once per frame.
    let latest = STARTING;
    let active = true;
    const stages = launchStages(!!instance.runtime);
    try {
      await launcher.launch(id, (e) => {
        if (!active || e.event !== "progress") return;
        latest = advance(latest, e.data, stages);
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          set({ progress: latest });
        });
      }, world);
      broadcast("game-started", { instanceId: id });
    } catch (e) {
      broadcast("game-exited", { instanceId: id, code: null });
      if (!(e instanceof BackendError && e.kind === "cancelled")) set({ error: { id, world, message: errorMessage(e) } });
    } finally {
      active = false;
      cancelAnimationFrame(frame);
      frame = 0;
      try {
        await refresh();
      } finally {
        set({ busyId: null, progress: null });
      }
    }
  },

  saveSettings: (settings: Settings) => {
    set((s) => (s.snapshot ? { snapshot: { ...s.snapshot, settings } } : s));
    return writeSettings(() => launcher.saveSettings(settings));
  },

  saveInstanceSettings: (id, settings) => {
    set((s) => s.snapshot ? {
      snapshot: { ...s.snapshot, instances: s.snapshot.instances.map((instance) => instance.id === id ? { ...instance, settings } : instance) },
    } : s);
    return writeSettings(() => launcher.setInstanceSettings(id, settings));
  },

  clearError: () => set({ error: null }),

  isRunning: (id: string) => get().snapshot?.running.includes(id) ?? false,

  startImport: (source: string, pack: PackHit, version?: Version) =>
    runImport({ source, projectId: pack.id, title: pack.title, iconUrl: pack.iconUrl, version, error: "" }, (onProgress) =>
      sources.importModpack(source, pack.id, version?.id, onProgress)
    ),

  startFileImport: (path: string) =>
    runImport({ source: "", projectId: path, title: path.split(/[\\/]/).pop() ?? path, iconUrl: null, file: true, error: "" }, (onProgress) =>
      launcher.importModpackFile(path, onProgress)
    ),
}));

/** Runs an install in the background, its state in `@/store/imports`; one already running for the same key is ignored. */
async function runImport(pending: PendingImport, run: (onProgress: (p: ImportProgress) => void) => Promise<Instance>) {
  const id = pending.projectId;
  if (imports.has(id)) return;
  imports.start(pending);
  try {
    const inst = await run((p) => imports.progress(id, p));
    const { select, refresh } = useLauncher.getState();
    select(inst.id);
    await refresh().catch((error) => toast(errorMessage(error), "critical"));
    imports.dismiss(id);
    toast(`${inst.name} is ready to play`);
  } catch (e) {
    if (e instanceof BackendError && e.kind === "cancelled") imports.dismiss(id);
    else imports.fail(id, errorMessage(e));
  }
}

/** Boots the initial snapshot and game listeners once at the app shell level. */
export function useLauncherInit() {
  const initError = useLauncher((s) => s.initError);
  if (initError) throw initError;

  useEffect(() => {
    let active = true;
    const { refresh } = useLauncher.getState();
    // Without the first snapshot there is nothing to show: rethrow into render so the app-level boundary offers a retry.
    refresh().catch((e) => {
      if (active) useLauncher.setState({ initError: e });
    });
    const unlisten = [
      gameLogs.listen(() => active),
      launcher.onGameExit(({ id, code }) => {
        if (!active) return;
        if (useLauncher.getState().quitId === id) useLauncher.setState({ quitId: null });
        broadcast("game-exited", { instanceId: id, code });
        if (!gameLogs.exited(id) && code) {
          useLauncher.setState({ error: { id, message: `Game crashed with exit code ${code}. Its log is in Console.` } });
        }
        void refresh();
      }),
    ];
    unlisten.forEach((u) => void u.catch(console.error));
    return () => {
      active = false;
      unlisten.forEach((u) => void u.then((f) => f(), () => {}));
    };
  }, []);
}

/** Progress of the running install/launch, null when idle. */
export const useProgress = () => useLauncher((s) => s.progress);

/** The instance the Play button targets. Re-evaluates only when instances or selectedId change. */
export function useSelectedInstance(): Instance | undefined {
  const instances = useLauncher((s) => s.snapshot?.instances);
  const selectedId = useLauncher((s) => s.selectedId);
  return useMemo(() => {
    if (!instances?.length) return undefined;
    return instances.find((i) => i.id === selectedId)
      ?? instances.reduce((latest, i) => recency(i) > recency(latest) ? i : latest);
  }, [instances, selectedId]);
}

/** Instances sorted by most recently played. */
export function useRecentInstances(): Instance[] {
  const instances = useLauncher((s) => s.snapshot?.instances);
  return useMemo(() => [...(instances ?? [])].sort((a, b) => recency(b) - recency(a)), [instances]);
}
