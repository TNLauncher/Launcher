import { gameLogs, useLauncher } from "@/entities/launcher";
import { errorMessage } from "@/shared/lib/format";
import { ConfirmDialog, toast } from "@/shared/ui";

export function ForceQuitDialog() {
  const inst = useLauncher((st) => st.quitId && st.quitId !== st.busyId && st.isRunning(st.quitId)
    ? st.snapshot?.instances.find((i) => i.id === st.quitId) : null);
  if (!inst) return null;
  const close = () => useLauncher.setState({ quitId: null });
  return (
    <ConfirmDialog open danger title={`Force quit “${inst.name}”?`} confirmLabel="Force quit" onCancel={close}
      onConfirm={() => {
        const state = useLauncher.getState();
        close();
        if (state.quitId !== inst.id || state.busyId === inst.id || !state.isRunning(inst.id)) return;
        gameLogs.stop(inst.id).catch((e) => toast(errorMessage(e), "critical"));
      }}>
      Unsaved progress may be lost. To save your world, quit from the game menu instead.
    </ConfirmDialog>
  );
}
