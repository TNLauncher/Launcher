import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { launcher } from "@/shared/api/launcher";
import { Banner, Button, EmptyState, IconButton, SectionHead, Skeleton } from "@/shared/ui";
import { backupWorld, supportsWorldLaunch, worldContext } from "@/features/world-actions";
import { WorldIcon } from "@/entities/world";
import { errorMessage } from "@/shared/lib/format";
import { lastPlayed } from "@/entities/instance";
import { useLauncher } from "@/entities/launcher";
import { openInstanceTab } from "@/shared/routes";
import type { Instance } from "@/shared/api/models";
import s from "./home.module.css";

const SHOWN = 6;

/** Where the player left off: the instance's latest worlds, each one click from playing. */
export function RecentWorlds({ inst }: { inst: Instance }) {
  const worlds = useQuery({ queryKey: ["worlds", inst.id], queryFn: () => launcher.listWorlds(inst.id) });
  const signedIn = useLauncher((st) => !!st.snapshot?.account);
  const quick = supportsWorldLaunch(inst);
  const launch = useLauncher((st) => st.launch);
  const blocked = useLauncher((st) => st.busyId !== null || (st.snapshot?.running.includes(inst.id) ?? false));
  const [copying, setCopying] = useState(false);
  const list = worlds.data ?? [];

  return (
    <div className={`${s.cell} ${s.pane} ${s.worldsPane}`}>
      <SectionHead
        title="Worlds"
        action={list.length > SHOWN && (
          <Button variant="link" onClick={() => openInstanceTab(inst.id, "worlds")}>All {list.length}</Button>
        )}
      />
      {worlds.isError && <Banner message={`Could not load worlds: ${errorMessage(worlds.error)}`} onRetry={() => worlds.refetch()} />}
      {worlds.isPending ? (
        <div className={s.worlds}>{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={48} />)}</div>
      ) : !worlds.data ? null : !list.length ? (
        <EmptyState icon="public">No worlds yet. Create one in game and it shows up here.</EmptyState>
      ) : (
        <div className={s.worlds}>
          {!quick && <span className="muted">Start the game and choose your world in Singleplayer.</span>}
          {list.slice(0, SHOWN).map((w) => (
            <div key={w.folder} className={s.world} {...worldContext(inst, w.folder, {
              icon: "content_copy", label: "Make a backup", disabled: copying, onSelect: async () => {
                setCopying(true);
                try { await backupWorld(inst.id, w.folder); }
                finally { setCopying(false); await worlds.refetch(); }
              },
            })}>
              <WorldIcon instanceId={inst.id} world={w} />
              <div className={s.worldText}>
                <strong>{w.folder}</strong>
                <span>{lastPlayed(w.played)}</span>
              </div>
              {quick && <IconButton icon={signedIn ? "play_arrow" : "login"} label={`${signedIn ? "Play" : "Sign in to play"} ${w.folder}`}
                disabled={blocked} onClick={() => launch(inst.id, w.folder)} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
