import { useId, useState, type CSSProperties } from "react";
import { Button, Icon, IconButton, Select } from "@/components/ui";
import { useChanged } from "@/hooks/useChanged";
import { cx } from "@/lib/cx";
import { errorMessage, lastPlayed, loaderIcon, loaderName, STAGE_LABEL } from "@/lib/format";
import { gameLogs, useGameStopping } from "@/store/gameLogs";
import { useLauncher, useProgress, useRecentInstances, useSelectedInstance } from "@/store/LauncherContext";
import { usePluginTabs } from "@/hooks/useSource";
import { openInstanceTab } from "@/store/instanceTab";
import { useUi } from "@/store/UiContext";
import { LaunchProgressDialog } from "./LaunchProgressDialog";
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
  const [stopFailure, setStopFailure] = useState<{ id: string; message: string } | null>(null);
  const [details, setDetails] = useState(false);
  const statusId = useId();
  const crashTabs = usePluginTabs("crash");
  const preparing = !!inst && busyId === inst.id;
  // A finished or cancelled launch closes its dialog; the next one starts closed.
  if (!preparing && details) setDetails(false);
  const pct = progress?.overall ?? 0;
  const known = pct > 0;

  const stopError = stopFailure?.id === inst?.id ? stopFailure?.message : undefined;
  const launchError = error?.id === inst?.id ? error : null;
  const failure = stopError ?? launchError?.message;
  let status = "";
  if (!inst) status = loaded ? "No instances yet" : "";
  else if (running) status = "In game";
  else if (preparing) status = progress ? `${STAGE_LABEL[progress.stage]}…` : "Starting…";
  else if (busyId) status = `Starting ${busyName ?? "another instance"}…`;
  else status = lastPlayed(inst.lastPlayed);

  function stop() {
    if (!inst) return;
    setStopFailure(null);
    gameLogs.stop(inst.id).catch((e) => setStopFailure({ id: inst.id, message: errorMessage(e) }));
  }

  function dismiss() {
    setStopFailure(null);
    if (!stopError) clearError();
  }

  const state = loaded && !hasInstances ? "create" : running ? "stop" : preparing ? "busy" : "play";
  // Each state arrives as a new button, but only after a real change: opening Home shows it settled.
  const swap = useChanged(state) && s.swap;

  let action;
  if (loaded && !hasInstances) {
    action = <Button key="create" variant="primary" size="lg" icon="add" className={cx(s.play, swap)} onClick={openNewInstance}>Create instance</Button>;
  } else if (running) {
    action = (
      <Button key="stop" variant="danger" size="lg" icon="stop" className={cx(s.play, swap)} disabled={stopping} onClick={stop}>
        {stopping ? "Stopping" : "Stop"}
      </Button>
    );
  } else if (preparing) {
    action = (
      <Button key="busy" variant="primary" size="lg" className={cx(s.play, swap, s.playBusy, !known && s.playSweep)} aria-busy="true"
        aria-haspopup="dialog" style={{ "--p": pct } as CSSProperties} onClick={() => setDetails(true)}>
        {progress ? STAGE_LABEL[progress.stage] : "Starting"}
        {known && <span className={cx(s.playPct, "mono")}>{Math.floor(pct * 100)}%</span>}
      </Button>
    );
  } else {
    action = (
      <Button key="play" variant={busyId ? "default" : "primary"} size="lg" icon="play_arrow" className={cx(s.play, swap, !busyId && s.playReady)}
        disabled={!inst || !!busyId} aria-describedby={statusId} onClick={() => inst && launch(inst.id)}>
        Play
      </Button>
    );
  }

  return (
    <div className={s.dockRight}>
      {failure ? (
        <div className={s.failure} role="alert">
          <Icon name="error" className={s.failureIcon} />
          <span id={statusId} className={cx(s.failureText, "selectable")}>{failure}</span>
          {!stopError && launchError && <Button size="sm" onClick={() => launch(launchError.id, launchError.world)}>Retry</Button>}
          {!stopError && inst && crashTabs.map((t) => (
            <Button key={t.key} size="sm" icon={t.icon} onClick={() => openInstanceTab(inst.id, t.key)}>
              {t.title}
            </Button>
          ))}
          {inst && <IconButton icon="article" label="Open logs" onClick={() => openInstanceTab(inst.id, "logs")} />}
          <IconButton icon="close" label="Dismiss" onClick={dismiss} />
        </div>
      ) : (
        <span id={statusId} className={cx(s.status, preparing && s.statusSr, running && s.live)} role="status" title={status}>{status}</span>
      )}
      {action}
      {inst && progress && <LaunchProgressDialog open={preparing && details} onClose={() => setDetails(false)} inst={inst} progress={progress} />}
    </div>
  );
}
