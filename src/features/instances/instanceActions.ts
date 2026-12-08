import { launcher } from "@/api/launcher";
import { contextActions } from "@/components/ui/ContextMenu";
import type { MenuItem } from "@/components/ui/Menu";
import { gameLogs } from "@/store/gameLogs";
import { openInstanceTab } from "@/store/instanceTab";
import { useLauncher } from "@/store/LauncherContext";
import { useUi } from "@/store/UiContext";
import type { Instance } from "@/types";

export function instanceContext({ id, name }: Instance, extra: MenuItem[] = []) {
  return contextActions(`${name} actions`, () => {
    const { busyId, progress, isRunning } = useLauncher.getState();
    // The backend reserves the instance in snapshot.running before it starts a process.
    const game: MenuItem = busyId === id
      ? { icon: "close", label: "Cancel launch", disabled: progress?.stage === "starting", onSelect: () => {
          const state = useLauncher.getState();
          if (state.busyId === id && state.progress?.stage !== "starting") return launcher.cancelLaunch(id);
        } }
      : isRunning(id)
        ? { icon: "stop", label: "Stop game", danger: true, disabled: gameLogs.isStopping(id), onSelect: () => {
            const state = useLauncher.getState();
            if (state.busyId !== id && state.isRunning(id)) return gameLogs.stop(id);
          } }
        : { icon: "play_arrow", label: "Launch", disabled: !!busyId, onSelect: () => {
            const state = useLauncher.getState();
            if (!state.busyId && !state.isRunning(id) && state.snapshot?.instances.some((entry) => entry.id === id)) return state.launch(id);
          } };
    return [
      game,
      { icon: "open_in_new", label: "Open instance", divide: true, onSelect: () => useUi.getState().navigate("instances", { instance: id }) },
      { icon: "article", label: "Logs", onSelect: () => openInstanceTab(id, "logs") },
      { icon: "public", label: "Worlds", onSelect: () => openInstanceTab(id, "worlds") },
      { icon: "photo_camera", label: "Screenshots", onSelect: () => openInstanceTab(id, "screenshots") },
      { icon: "tune", label: "Instance settings", onSelect: () => openInstanceTab(id, "settings") },
      { icon: "folder_open", label: "Open folder", onSelect: () => launcher.openInstanceDir(id) },
      ...extra,
    ];
  });
}
