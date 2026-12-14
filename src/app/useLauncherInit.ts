import { useEffect } from "react";
import { gameLogs, useLauncher } from "@/entities/launcher";
import { launcher } from "@/shared/api/launcher";
import { broadcast } from "@/shared/api/pluginBridge";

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
          useLauncher.setState({ error: { id, message: `Game crashed with exit code ${code}.` } });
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
