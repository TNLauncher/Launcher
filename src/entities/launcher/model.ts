import { replaceEqualDeep } from "@tanstack/react-query";
import { useMemo } from "react";
import { create } from "zustand";
import { launcher } from "@/shared/api/launcher";
import type { Instance } from "@/shared/api/models";
import { gameLogs } from "./gameLogs";
import { createLaunchState } from "./launch";
import type { LauncherState } from "./state";

const SELECTED_KEY = "selected";

function readSelected(): string {
  try {
    return localStorage.getItem(SELECTED_KEY) ?? "";
  } catch {
    return "";
  }
}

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

export const useLauncher = create<LauncherState>((set, get, store) => ({
  ...createLaunchState(set, get, store),
  snapshot: null,
  initError: null,
  selectedId: readSelected(),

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

  saveSettings: (settings) => {
    set((s) => (s.snapshot ? { snapshot: { ...s.snapshot, settings } } : s));
    return writeSettings(() => launcher.saveSettings(settings));
  },

  saveInstanceSettings: (id, settings) => {
    set((s) => s.snapshot ? {
      snapshot: { ...s.snapshot, instances: s.snapshot.instances.map((instance) => instance.id === id ? { ...instance, settings } : instance) },
    } : s);
    return writeSettings(() => launcher.setInstanceSettings(id, settings));
  },

  isRunning: (id: string) => get().snapshot?.running.includes(id) ?? false,
}));

/** Sort key for "recent": last launch, or creation for never-played instances. */
export const recency = (i: Instance) => Math.max(i.lastPlayed, i.created);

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
