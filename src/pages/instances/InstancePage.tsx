import { useQuery } from "@tanstack/react-query";
import { launcher } from "@/shared/api/launcher";
import { sources } from "@/shared/api/sources";
import { Banner, Button, Chip, Icon, IconButton } from "@/shared/ui";
import { cx } from "@/shared/lib/cx";
import { InstanceContent } from "./InstanceContent";
import { UpdateDialog } from "./UpdateDialog";
import { useInstanceBulkUpdate } from "./useContent";
import { lastPlayed, loaderIcon, loaderLabel, playTime } from "@/entities/instance";
import { usePluginTabs, useSourceEnabled } from "@/entities/plugin";
import { openInstanceTab, useRestoreDetailScroll, useUi } from "@/shared/routes";
import { PlayButton } from "@/features/launch-game";
import { useLauncher } from "@/entities/launcher";
import { useBackLabel } from "@/features/navigation";
import type { Instance } from "@/shared/api/models";
import { instanceContext } from "@/features/instance-actions";
import { packColor, projectStyles as s } from "@/entities/project";
import local from "./instances.module.css";

/** One instance: header with launch, then its mods, resource packs and shaders. */
export function InstancePage({ instance: i, onBack }: { instance: Instance; onBack(): void }) {
  useRestoreDetailScroll();
  const launch = useLauncher((st) => st.launch);
  const error = useLauncher((st) => st.error?.id === i.id ? st.error : null);
  const clearError = useLauncher((st) => st.clearError);
  const running = useLauncher((st) => st.busyId !== i.id && st.isRunning(i.id));
  const contentDetailOpen = useUi((st) => st.route.content?.instanceId === i.id);
  const bulkUpdate = useInstanceBulkUpdate(i);
  const ref = i.pack;
  const sourceOn = useSourceEnabled(ref?.source);
  const pack = useQuery({ queryKey: ["project", ref?.source, ref?.project], queryFn: () => sources.project(ref!.source, ref!.project), enabled: !!ref && sourceOn });
  const banner = pack.data?.gallery.find((g) => g.featured)?.url ?? pack.data?.gallery[0]?.url;
  const icon = i.icon || pack.data?.iconUrl;
  const color = pack.data?.color;
  const backLabel = useBackLabel();
  const headerTabs = usePluginTabs("header");

  return (
    <div className={s.packPage} style={{ "--pack": packColor(color) } as React.CSSProperties}>
      <div className={s.packHero} hidden={contentDetailOpen} {...instanceContext(i)}>
        {banner && <img className={s.packHeroBg} src={banner} alt="" />}
        <div className={s.packHeroInner}>
          <Button variant="overlay" size="sm" icon="arrow_back" className={s.packBack} onClick={onBack}>
            {backLabel}
          </Button>
          <div className={s.packHeroMain}>
            <span className={cx(s.packIcon, s.big)}>{icon ? <img src={icon} alt="" /> : <Icon name={loaderIcon(i)} />}</span>
            <div className={s.packHeroText}>
              <h1>{i.name}</h1>
              <div className={s.packMeta}>
                <Chip variant="tag">{i.version}</Chip>
                <Chip>{loaderLabel(i)}</Chip>
                {ref && (
                  <Chip variant="ghost" icon="inventory_2">
                    {pack.data?.title ?? "Modpack"} {ref.version}
                  </Chip>
                )}
                <span className={s.stat}>{lastPlayed(i.lastPlayed)}</span>
                {i.playSeconds > 0 && <span className={s.stat}>{playTime(i.playSeconds)}</span>}
              </div>
            </div>
            <div className={local.instanceActions}>
              {bulkUpdate.canUpdate && (
                <Button
                  variant="overlay"
                  icon="upgrade"
                  loading={bulkUpdate.checking || bulkUpdate.busy}
                  disabled={running}
                  title="Check mods, resource packs and shaders for updates"
                  onClick={bulkUpdate.check}
                >
                  Update all
                </Button>
              )}
              <UpdateDialog candidates={bulkUpdate.candidates} onClose={bulkUpdate.dismiss} onConfirm={bulkUpdate.apply} />
              {headerTabs.map((t) => (
                <Button key={t.key} variant="overlay" icon={t.icon} onClick={() => openInstanceTab(i.id, t.key)}>
                  {t.title}
                </Button>
              ))}
              <IconButton icon="folder_open" label="Open instance folder" variant="overlay" onClick={() => launcher.openInstanceDir(i.id)} />
              <PlayButton inst={i} primary />
            </div>
          </div>
        </div>
      </div>
      <div className={cx(!contentDetailOpen && local.instanceBody)}>
        {error && !contentDetailOpen && <Banner message={`${i.name} · ${error.message}`} onLogs={() => openInstanceTab(i.id, "logs")} onRetry={() => launch(i.id, error.world)} onDismiss={clearError} />}
        <InstanceContent key={i.id} instance={i} />
      </div>
    </div>
  );
}
