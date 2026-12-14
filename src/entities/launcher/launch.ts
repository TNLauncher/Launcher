import type { StateCreator } from "zustand";
import { BackendError } from "@/shared/api/ipc";
import { launcher } from "@/shared/api/launcher";
import { broadcast } from "@/shared/api/pluginBridge";
import { errorMessage } from "@/shared/lib/format";
import { useUi } from "@/shared/routes";
import { gameLogs } from "./gameLogs";
import type { LauncherState, LaunchState } from "./state";
import { advance, launchStages, type LaunchProgress } from "./progress";

const STARTING: LaunchProgress = { stage: "resolving", done: 0, total: 0, overall: 0, step: -1 };

export const createLaunchState: StateCreator<LauncherState, [], [], LaunchState> = (set, get) => ({
  busyId: null,
  quitId: null,
  progress: null,
  error: null,

  clearError: () => set({ error: null }),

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
    let frame = 0;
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
      try {
        await refresh();
      } finally {
        set({ busyId: null, progress: null });
      }
    }
  },
});
