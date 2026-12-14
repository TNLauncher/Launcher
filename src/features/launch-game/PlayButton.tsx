import { useState, type CSSProperties } from "react";
import { launcher } from "@/shared/api/launcher";
import { Button, Dialog, Icon, ProgressBar } from "@/shared/ui";
import { cx } from "@/shared/lib/cx";
import { errorMessage } from "@/shared/lib/format";
import { launchStages, STAGE_LABEL, useLauncher, type LaunchProgress } from "@/entities/launcher";
import type { Instance } from "@/shared/api/models";
import s from "./launch.module.css";

/** Keep the same focus target when Play becomes the progress control. */
export function PlayButton({ inst, primary, className, statusId }: {
  inst: Instance; primary?: boolean; className?: string; statusId?: string;
}) {
  const launch = useLauncher((st) => st.launch);
  const signedIn = useLauncher((st) => !!st.snapshot?.account);
  const progress = useLauncher((st) => st.busyId === inst.id ? st.progress : null);
  const running = useLauncher((st) => st.busyId !== inst.id && st.isRunning(inst.id));
  const blocked = useLauncher((st) => st.busyId !== null && st.busyId !== inst.id);
  const [open, setOpen] = useState(false);
  if (!progress && open) setOpen(false);
  const pct = progress?.overall ?? 0;
  return (
    <>
      <Button variant={primary && !blocked ? "primary" : "default"} size={primary ? "lg" : "md"}
        className={cx(className, progress && s.playBusy, progress && !pct && s.playSweep)}
        style={progress ? { "--p": pct } as CSSProperties : undefined}
        aria-describedby={statusId} aria-haspopup={progress ? "dialog" : undefined}
        title={progress ? "View launch details" : undefined} aria-live={progress ? "polite" : undefined}
        disabled={running || blocked} icon={progress ? undefined : signedIn || running ? "play_arrow" : "login"}
        onClick={() => progress ? setOpen(true) : launch(inst.id)}>
        {progress ? (
          <>
            {STAGE_LABEL[progress.stage]}
            {pct > 0 && <span aria-live="off" className={cx(s.playPct, "mono")}>{Math.floor(pct * 100)}%</span>}
            <Icon name="expand_more" />
          </>
        ) : running ? "Running" : signedIn ? "Play" : "Sign in to play"}
      </Button>
      {progress && <LaunchProgressDialog open={open} onClose={() => setOpen(false)} inst={inst} progress={progress} />}
    </>
  );
}

/** Every stage of a launch that is still downloading, with a way out. */
function LaunchProgressDialog({ open, onClose, inst, progress }: { open: boolean; onClose(): void; inst: Instance; progress: LaunchProgress }) {
  const [error, setError] = useState<string | null>(null);
  const stages = launchStages(!!inst.runtime);
  const pct = Math.floor(progress.overall * 100);
  // Past this point the game is spawning; there is nothing left to cancel.
  const starting = progress.stage === "starting";

  function cancel() {
    setError(null);
    launcher.cancelLaunch(inst.id).catch((e) => setError(errorMessage(e)));
  }

  return (
    <Dialog open={open} onClose={onClose} className={s.stagesDialog} title={`Launching ${inst.name}`}
      aside={<span className={s.stagesPct}>{pct}%</span>}
      actions={
        <>
          <Button onClick={onClose}>Hide</Button>
          <Button variant="danger" icon="close" disabled={starting} onClick={cancel}>Cancel launch</Button>
        </>
      }>
      <ProgressBar label="Launch progress" value={progress.overall || undefined} />
      <ul className={s.stages}>
        {stages.map(([stage], i) => {
          const done = i < progress.step || starting;
          const current = !done && i === progress.step && progress.stage === stage;
          return (
            <li key={stage} className={cx(s.stageRow, current && s.stageCurrent)} aria-current={current ? "step" : undefined}>
              <span className={s.stageMark}>{done ? <Icon name="check_circle" fill /> : <span className={s.stageRing} />}</span>
              <span className={s.stageName}>{STAGE_LABEL[stage]}</span>
              {current && progress.total > 0 && <span className={s.stageCount}>{progress.done} / {progress.total}</span>}
            </li>
          );
        })}
      </ul>
      {error && <p className={s.stagesError} role="alert">{error}</p>}
    </Dialog>
  );
}
