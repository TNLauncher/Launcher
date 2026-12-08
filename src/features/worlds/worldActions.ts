import { launcher } from "@/api/launcher";
import { contextActions } from "@/components/ui/ContextMenu";
import type { MenuItem } from "@/components/ui/Menu";
import { toast } from "@/components/ui/Toast";
import { copyText } from "@/lib/clipboard";
import { useLauncher } from "@/store/LauncherContext";

export async function backupWorld(id: string, folder: string) {
  const name = await launcher.copyWorld(id, folder);
  toast(`Copied as ${name}`, "info", "content_copy");
}

export function worldContext(id: string, folder: string, backup: MenuItem, remove?: MenuItem) {
  return contextActions(`${folder} actions`, () => {
    const state = useLauncher.getState();
    return [
      { icon: "play_arrow", label: "Play world", disabled: !!state.busyId || state.isRunning(id), onSelect: () => {
        const current = useLauncher.getState();
        if (!current.busyId && !current.isRunning(id)) return current.launch(id, folder);
      } },
      backup,
      { icon: "folder_open", label: "Open saves folder", onSelect: () => launcher.openInstanceDir(id, "saves") },
      { icon: "content_copy", label: "Copy world name", onSelect: () => copyText(folder) },
      ...(remove ? [remove] : []),
    ];
  });
}
