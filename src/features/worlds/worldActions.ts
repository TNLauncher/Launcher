import { launcher } from "@/api/launcher";
import { contextActions } from "@/components/ui/ContextMenu";
import type { MenuItem } from "@/components/ui/Menu";
import { toast } from "@/components/ui/Toast";
import { copyText } from "@/lib/clipboard";
import { useLauncher } from "@/store/LauncherContext";
import type { Instance } from "@/types";

// Unknown versions and plugin runtimes leave the capability check to the launcher.
export function supportsWorldLaunch({ version, runtime }: Instance) {
  if (runtime) return true;
  const release = /^1\.(\d+)(?:\.|-|$)/.exec(version);
  if (release) return Number(release[1]) >= 20;
  const snapshot = /^(\d{2})w(\d{2})[a-z]$/.exec(version);
  return !snapshot || snapshot[1] + snapshot[2] >= "2314";
}

export async function backupWorld(id: string, folder: string) {
  const name = await launcher.copyWorld(id, folder);
  toast(`Copied as ${name}`, "info", "content_copy");
}

export function worldContext(instance: Instance, folder: string, backup: MenuItem, remove?: MenuItem) {
  const { id } = instance;
  const quick = supportsWorldLaunch(instance);
  return contextActions(`${folder} actions`, () => {
    const state = useLauncher.getState();
    return [
      { icon: state.snapshot?.account ? "play_arrow" : "login",
        label: !state.snapshot?.account ? "Sign in to play" : quick ? "Play world" : "Play instance",
        disabled: !!state.busyId || state.isRunning(id), onSelect: () => state.launch(id, quick ? folder : undefined) },
      backup,
      { icon: "folder_open", label: "Open saves folder", onSelect: () => launcher.openInstanceDir(id, "saves") },
      { icon: "content_copy", label: "Copy world name", onSelect: () => copyText(folder) },
      ...(remove ? [remove] : []),
    ];
  });
}
