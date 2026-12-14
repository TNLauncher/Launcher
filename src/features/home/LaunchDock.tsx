import { useId } from "react";
import { Button, ConfirmDialog, Icon, IconButton, Select, toast } from "@/components/ui";
import { useChanged } from "@/hooks/useChanged";
import { cx } from "@/lib/cx";
import { errorMessage, lastPlayed, loaderIcon, loaderName, STAGE_LABEL } from "@/lib/format";
import { gameLogs, useGameStopping } from "@/store/gameLogs";
import { useLauncher, useProgress, useRecentInstances, useSelectedInstance } from "@/store/LauncherContext";
import { usePluginTabs } from "@/hooks/useSource";
import { openInstanceTab } from "@/store/instanceTab";
import { useUi } from "@/store/UiContext";
import { PlayButton } from "./LaunchProgressDialog";
import { instanceContext } from "@/features/instances/instanceActions";
import s from "./home.module.css";

export function LaunchDock() {
  return (
    <footer className={s.dock}>
      <DockInstance />
      <DockAction />
    </footer>
  );
}

/** Kept apart from the action so per-frame launch progress doesn't re-render the picker. */
function DockInstance() {
  const inst = useSelectedInstance();
  const select = useLauncher((st) => st.select);
  const globalRam = useLauncher((st) => st.snapshot?.settings.ramMb ?? 0);
  const instances = useRecentInstances();
  const ramGb = +((inst?.settings.ramMb ?? globalRam) / 1024).toFixed(1);
  if (!inst) return <div className={s.dockLeft} />;
  return (
    <div className={s.dockLeft} {...instanceContext(inst)}>
      <Select label="Instance" variant="pill" className={s.card} value={inst.id} onChange={select}
        options={instances.map((i) => ({ value: i.id, label: i.name, hint: i.version }))}>
        <span className={s.cardIcon}>{inst.icon ? <img src={inst.icon} alt="" /> : <Icon name={loaderIcon(inst)} />}</span>
        <span className={s.cardText}>
          <span className={s.cardName}>{inst.name}</span>
          <span className={s.cardSub}>{inst.version} · {loaderName(inst)}{ramGb > 0 && ` · ${ramGb} GB`}</span>
        </span>
      </Select>
      <IconButton icon="article" label="Open logs" onClick={() => openInstanceTab(inst.id, "logs")} />
    </div>
  );
}

function DockAction() {
  const inst = useSelectedInstance();
  const launch = useLauncher((st) => st.launch);
  const busyId = useLauncher((st) => st.busyId);
  const busyName = useLauncher((st) => (st.busyId ? st.snapshot?.instances.find((i) => i.id === st.busyId)?.name : undefined));
  const error = useLauncher((st) => st.error);
  const clearError = useLauncher((st) => st.clearError);
  const running = useLauncher((st) => !!inst && st.busyId !== inst.id && st.isRunning(inst.id));
  const loaded = useLauncher((st) => st.snapshot !== null);
  const hasInstances = useLauncher((st) => !!st.snapshot?.instances.length);
  const progress = useProgress();
  const openNewInstance = useUi((st) => st.openNewInstance);
  const stopping = useGameStopping(inst?.id);
  const signedIn = useLauncher((st) => !!st.snapshot?.account);
  const statusId = useId();
  const crashTabs = usePluginTabs("crash");
  const preparing = !!inst && busyId === inst.id;
  const launchError = error?.id === inst?.id ? error : null;
  let status = "";
  if (!inst) status = loaded ? "No instances yet" : "";
  else if (running) status = "In game";
  else if (preparing) status = progress ? `${STAGE_LABEL[progress.stage]}…` : "Starting…";
  else if (busyId) status = `Starting ${busyName ?? "another instance"}…`;
  else status = lastPlayed(inst.lastPlayed);

  const state = loaded && !hasInstances ? "create" : running ? "stop" : preparing ? "busy" : "play";
  const swap = useChanged(state) && s.swap;

  let action;
  if (loaded && !hasInstances) {
    action = <Button key="create" variant="primary" size="lg" icon="add" className={cx(s.play, swap)} onClick={openNewInstance}>Create instance</Button>;
  } else if (running && inst) {
    action = (
      <Button key="stop" variant="danger" size="lg" icon="stop" className={cx(s.play, swap)} disabled={stopping} aria-haspopup="dialog" onClick={() => useLauncher.setState({ quitId: inst.id })}>
        {stopping ? "Stopping" : "Force quit…"}
      </Button>
    );
  } else if (inst) {
    action = <PlayButton inst={inst} primary className={cx(s.play, swap, !busyId && s.playReady)} statusId={statusId} />;
  } else {
    action = <Button variant="primary" size="lg" icon="play_arrow" className={s.play} disabled>Play</Button>;
  }

  return (
    <div className={s.dockRight}>
      {launchError && inst ? (
        <div className={s.failure} role="alert">
          <Icon name="error" className={s.failureIcon} />
          <span id={statusId} className={cx(s.failureText, "selectable")}>{inst.name} · {launchError.message}</span>
          <Button size="sm" icon="article" onClick={() => openInstanceTab(inst.id, "logs")}>Open logs</Button>
          <Button size="sm" disabled={!!busyId || running} onClick={() => launch(launchError.id, launchError.world)}>{signedIn ? "Retry" : "Sign in to play"}</Button>
          {crashTabs.map((t) => (
            <Button key={t.key} size="sm" icon={t.icon} onClick={() => openInstanceTab(inst.id, t.key)}>
              {t.title}
            </Button>
          ))}
          <IconButton icon="close" label="Dismiss" onClick={clearError} />
        </div>
      ) : (
        <span id={statusId} className={cx(s.status, preparing && s.statusSr, running && s.live)} role="status" title={status}>{status}</span>
      )}
      {action}
    </div>
  );
}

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
