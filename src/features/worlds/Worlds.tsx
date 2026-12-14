import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { launcher } from "@/api/launcher";
import { useBlobUrl } from "@/hooks/useBlobUrl";
import { Banner, Button, ConfirmDialog, EmptyState, Icon, IconButton, Skeleton, toast } from "@/components/ui";
import { errorMessage, lastPlayed } from "@/lib/format";
import { useLauncher } from "@/store/LauncherContext";
import type { Instance, World } from "@/types";
import { backupWorld, supportsWorldLaunch, worldContext } from "./worldActions";
import s from "./worlds.module.css";

/** The instance's `saves/` folder: play a world straight away, copy or delete it. */
export function Worlds({ instance }: { instance: Instance }) {
  const id = instance.id;
  const worlds = useQuery({ queryKey: ["worlds", id], queryFn: () => launcher.listWorlds(id) });
  const signedIn = useLauncher((st) => !!st.snapshot?.account);
  const quick = supportsWorldLaunch(instance);
  const launch = useLauncher((st) => st.launch);
  const running = useLauncher((st) => st.snapshot?.running.includes(id) ?? false);
  const busy = useLauncher((st) => st.busyId !== null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = worlds.data ?? [];

  const act = (action: Promise<unknown>) =>
    action
      .then(() => setError(""))
      .catch((e) => setError(errorMessage(e)))
      .finally(() => worlds.refetch());

  const copy = (folder: string) => {
    setCopying(folder);
    act(backupWorld(id, folder)).finally(() => setCopying(null));
  };

  return (
    <section className={s.pane} aria-label="Worlds">
      <div className={s.head}>
        <h3>Worlds</h3>
        {worlds.data && <span className="mono">{list.length}</span>}
        <IconButton icon="folder_open" label="Open saves folder" className={s.folder} onClick={() => act(launcher.openInstanceDir(id, "saves"))} />
      </div>
      {error && <Banner message={error} onDismiss={() => setError("")} />}
      {worlds.isError && <Banner message={`Could not load worlds: ${errorMessage(worlds.error)}`} onRetry={() => worlds.refetch()} />}

      {worlds.isPending ? (
        Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={64} />)
      ) : !worlds.data ? null : !list.length ? (
        <EmptyState icon="public">No worlds yet. Create one in game and it shows up here.</EmptyState>
      ) : (
        <div className={s.list}>
          {!quick && <span className="muted">Start the game and choose your world in Singleplayer.</span>}
          {list.map((w) => (
            <div key={w.folder} className={s.world} {...worldContext(instance, w.folder,
              { icon: "content_copy", label: "Make a backup", disabled: !!copying, onSelect: () => copy(w.folder) },
              { icon: "delete", label: "Delete…", divide: true, danger: true, disabled: running || busy, onSelect: () => setRemoving(w.folder) },
            )}>
              <WorldIcon instanceId={id} world={w} />
              <div className={s.text}>
                <strong>{w.folder}</strong>
                <span>{lastPlayed(w.played)}</span>
              </div>
              <div className={s.actions}>
                <IconButton icon="content_copy" label={`Copy ${w.folder}`} title="Make a copy (backup)" disabled={!!copying} onClick={() => copy(w.folder)} />
                <IconButton icon="delete" label={`Delete ${w.folder}`} variant="danger" disabled={running || busy} onClick={() => setRemoving(w.folder)} />
                {quick && <Button icon={signedIn ? "play_arrow" : "login"} disabled={running || busy} onClick={() => launch(id, w.folder)}>
                  {signedIn ? "Play" : "Sign in to play"}
                </Button>}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!removing}
        title={`Delete “${removing}”?`}
        confirmLabel="Delete"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const state = useLauncher.getState();
          if (state.isRunning(id) || state.busyId === id) toast("Stop the instance before deleting a world", "critical");
          else if (removing) act(launcher.deleteWorld(id, removing));
          setRemoving(null);
        }}
      >
        The world is removed from disk. This cannot be undone. Make a copy first if you may want it back.
      </ConfirmDialog>
    </section>
  );
}

export function WorldIcon({ instanceId, world: w }: { instanceId: string; world: World }) {
  const src = useBlobUrl(w.icon ? `${instanceId}/${w.folder}/${w.played}` : null, () => launcher.worldIcon(instanceId, w.folder));
  return <span className={s.icon}>{src ? <img src={src} alt="" /> : <Icon name="public" />}</span>;
}
