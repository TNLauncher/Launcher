import { useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useId, useEffect, useMemo, useState } from "react";
import { launcher } from "@/shared/api/launcher";
import { primaryFile, sources, type Hit, type SourceInfo, type Version } from "@/shared/api/sources";
import { useBackLabel } from "@/features/navigation";
import { Banner, Button, Chip, ConfirmDialog, Field, Icon, IconButton, Select, Switch, Tab, TabPanel, Tabs, toast } from "@/shared/ui";
import { Markdown } from "@/shared/ui/Markdown";
import { About, Gallery, TextSkeleton, VersionList } from "@/widgets/project-details";
import { packColor, projectStyles as s } from "@/entities/project";
import { useFavorites } from "@/features/favorites";
import { cx } from "@/shared/lib/cx";
import { ago, compact, dateLabel, errorMessage, megabytes } from "@/shared/lib/format";
import { CONTENT_KINDS, loaderLabel, loaderList } from "@/entities/instance";
import { useLauncher } from "@/entities/launcher";
import { useRestoreDetailScroll, useRouteState, type ContentTarget } from "@/shared/routes";
import type { ContentKind, Instance } from "@/shared/api/models";
import cs from "./content.module.css";
import { fetchCompatibleVersions, label, useContent, type ContentItem } from "./useContent";

type Section = "description" | "gallery" | "versions";

/** Full in-app page for a mod, resource pack, or shader inside an instance. */
export function ContentDetail({
  source,
  target,
  instance,
  content,
  onBack,
  onOpenProject,
}: {
  source: SourceInfo;
  target: ContentTarget;
  instance: Instance;
  content: ReturnType<typeof useContent>;
  onBack(): void;
  onOpenProject?(target: ContentTarget): void;
}) {
  useRestoreDetailScroll();
  const { kind, project: summary } = target;
  const id = summary.id;
  const project = useQuery({ queryKey: ["project", source.id, id], queryFn: () => sources.project(source.id, id) });
  const versions = useQuery({
    queryKey: ["content-versions", source.id, id, kind, instance.version, instance.loader],
    queryFn: ({ signal }) => fetchCompatibleVersions(source.id, id, kind, instance.version, instance.loader, signal),
  });
  const panel = useId();
  const [savedTab, setTab] = useRouteState<Section>("content.tab", "description");
  const backLabel = useBackLabel();
  const [versionId, setVersionId] = useState("");
  const favorites = useFavorites(source.id, kind);
  const favorite = favorites.ids.has(id);

  useEffect(() => {
    setVersionId("");
  }, [id]);

  const installedItem = useMemo(() => content.items?.find((i) => i.project?.id === id), [content.items, id]);
  const all = versions.data ?? [];
  const defaultVersion = installedItem?.currentVersion ?? all.find((v) => v.channel === "release") ?? all[0];
  const selectedVersion = all.find((v) => v.id === versionId) ?? defaultVersion;

  const gallery = useMemo(
    () => [...(project.data?.gallery ?? [])].sort((a, b) => Number(b.featured) - Number(a.featured)),
    [project.data]
  );
  const tab = savedTab === "gallery" && !gallery.length ? "description" : savedTab;
  const title = project.data?.title ?? summary.title;
  const description = project.data?.description ?? summary.description;
  const iconUrl = project.data?.iconUrl ?? summary.iconUrl;
  const color = project.data?.color ?? summary.color ?? null;
  const banner = summary.bannerUrl ?? gallery[0]?.url;

  const favHit: Hit = {
    id,
    slug: id,
    title,
    author: summary.author ?? "",
    description,
    iconUrl,
    downloads: summary.downloads ?? 0,
    follows: summary.follows ?? 0,
    categories: [],
    gameVersions: [instance.version],
    updated: summary.updated ?? project.data?.published ?? new Date().toISOString(),
    bannerUrl: banner ?? null,
    color,
  };

  return (
    <div className={s.packPage} style={{ "--pack": packColor(color) } as React.CSSProperties}>
      <div className={s.packHero}>
        {banner && <img className={s.packHeroBg} src={banner} alt="" />}
        <div className={s.packHeroInner}>
          <div className={s.packBar}>
            <Button variant="overlay" size="sm" icon="arrow_back" onClick={onBack}>
              {backLabel}
            </Button>
            <IconButton
              icon="star"
              variant="overlay"
              fill={favorite}
              aria-pressed={favorite}
              label={favorite ? "Remove from favorites" : "Add to favorites"}
              onClick={() => favorites.toggle(favHit)}
            />
          </div>
          <div className={s.packHeroMain}>
            <span className={cx(s.packIcon, s.big)}>
              {iconUrl ? <img src={iconUrl} alt="" /> : <Icon name={CONTENT_KINDS[kind].icon} />}
            </span>
            <div className={s.packHeroText}>
              <h1>{title}</h1>
              <p>{description}</p>
              <div className={s.packMeta}>
                {summary.author && (
                  <span className={s.stat}>
                    by <b>{summary.author}</b>
                  </span>
                )}
                {summary.downloads != null && (
                  <span className={cx(s.stat, "mono")}>
                    <Icon name="download" />
                    {compact(summary.downloads)}
                  </span>
                )}
                {summary.follows != null && (
                  <span className={cx(s.stat, "mono")}>
                    <Icon name="favorite" />
                    {compact(summary.follows)}
                  </span>
                )}
                {summary.updated && (
                  <span className={s.stat}>
                    <Icon name="update" />
                    Updated {ago(summary.updated)}
                  </span>
                )}
                <Chip variant="tag">{instance.version}</Chip>
                <Chip>{loaderLabel(instance)}</Chip>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className={s.packColumns}>
        <div className={s.packContent}>
          <Tabs label="Project sections">
            <Tab panel={panel} value="description" selected={tab === "description"} onSelect={() => setTab("description")}>
              Description
            </Tab>
            {gallery.length > 0 && (
              <Tab panel={panel} value="gallery" selected={tab === "gallery"} onSelect={() => setTab("gallery")} count={gallery.length}>
                Gallery
              </Tab>
            )}
            <Tab panel={panel} value="versions" selected={tab === "versions"} onSelect={() => setTab("versions")} count={all.length || undefined}>
              Versions
            </Tab>
          </Tabs>
          <TabPanel id={panel} selected={tab}>
            {tab === "description" && project.isError ? (
              <Banner message={`Could not load this ${CONTENT_KINDS[kind].one}: ${errorMessage(project.error)}`} onRetry={() => project.refetch()} />
            ) : tab === "description" ? (
              project.data ? <Markdown source={project.data.body} /> : <TextSkeleton />
            ) : tab === "gallery" ? (
              <Gallery images={gallery} />
            ) : versions.isError ? (
              <Banner message={`Could not load versions: ${errorMessage(versions.error)}`} onRetry={() => versions.refetch()} />
            ) : (
              <VersionList
                versions={all}
                loading={versions.isPending}
                empty="No compatible versions found."
                installedVersionId={installedItem?.currentVersion?.id}
                selected={selectedVersion}
                onSelect={(v) => setVersionId(v.id)}
              />
            )}
          </TabPanel>
        </div>

        <aside className={s.packSide}>
          <ManageCard
            key={`${source.id}:${instance.id}:${kind}:${id}`}
            source={source}
            kind={kind}
            projectId={id}
            projectTitle={title}
            projectUrl={project.data?.links[0]?.url}
            instance={instance}
            content={content}
            installedItem={installedItem}
            versions={all}
            loading={versions.isPending}
            error={versions.isError ? errorMessage(versions.error) : ""}
            onRetry={() => versions.refetch()}
            selectedVersion={selectedVersion}
            onSelectVersion={setVersionId}
          />
          {selectedVersion && kind === "mod" && (
            <DependenciesCard
              source={source}
              instance={instance}
              version={selectedVersion}
              manual={primaryFile(selectedVersion)?.url === ""}
              installedProjects={content.installedProjects}
              onOpenProject={onOpenProject}
            />
          )}
          {project.data && <About project={project.data} />}
        </aside>
      </div>
    </div>
  );
}

function ManageCard(p: {
  source: SourceInfo;
  kind: ContentKind;
  projectId: string;
  projectTitle: string;
  projectUrl?: string;
  instance: Instance;
  content: ReturnType<typeof useContent>;
  installedItem?: ContentItem;
  versions: Version[];
  loading: boolean;
  error: string;
  onRetry(): void;
  selectedVersion?: Version;
  onSelectVersion(id: string): void;
}) {
  const { source, kind, projectId, projectTitle, instance, content, installedItem, versions, selectedVersion, onSelectVersion } = p;
  const running = useLauncher((st) => st.snapshot?.running.includes(instance.id) ?? false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [removing, setRemoving] = useState(false);

  const latest = versions[0];
  const installedVersion = installedItem?.currentVersion;
  const isSelectedInstalled =
    !!installedItem &&
    !!selectedVersion &&
    (installedVersion
      ? selectedVersion.id === installedVersion.id
      : selectedVersion.number === installedItem.versionNumber ||
        selectedVersion.files.some((f) => f.filename === installedItem.file.replace(/\.disabled$/, "")));

  const file = selectedVersion && primaryFile(selectedVersion);
  const manual = file?.url === "" && !isSelectedInstalled;
  const latestNeedsManualDownload = latest && primaryFile(latest)?.url === "";
  const curseForgeProject = source.id === "curseforge"
    ? p.projectUrl?.match(/^(https:\/\/(?:www\.)?curseforge\.com\/minecraft\/[^/?#\\]+\/[^/?#\\]+)\/?(?:[?#].*)?$/i)?.[1]
    : undefined;
  const filePage = curseForgeProject && selectedVersion && /^\d+$/.test(selectedVersion.id)
    ? `${curseForgeProject}/files/${selectedVersion.id}`
    : undefined;
  const downloadPage = filePage ?? curseForgeProject ?? (source.id !== "curseforge" && /^https?:\/\//i.test(p.projectUrl ?? "") ? p.projectUrl : undefined);
  const folder = CONTENT_KINDS[kind].folder;
  const itemBusy = busy || (installedItem ? content.busyFiles.has(installedItem.file) : false);

  useEffect(() => setActionError(""), [selectedVersion?.id]);

  const runAction = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setActionError("");
    try {
      await action();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleInstallOrSwitch = () => {
    if (!selectedVersion || running) return;
    return runAction(async () => {
      if (installedItem) {
        await content.switchVersion(installedItem, selectedVersion.id);
        toast(`Switched ${projectTitle} to ${selectedVersion.number}`);
      } else {
        await sources.installContent(source.id, instance.id, kind, projectId, [...content.installedProjects], {
          version: selectedVersion.id,
        }).finally(content.reload);
        toast(`Installed ${projectTitle} ${selectedVersion.number}`);
      }
    });
  };

  const handleUpdateLatest = () => {
    if (!installedItem || !latest || running) return;
    if (latestNeedsManualDownload) {
      onSelectVersion(latest.id);
      return;
    }
    return runAction(async () => {
      await content.updateItem(installedItem);
      onSelectVersion(latest.id);
      toast(`Updated ${projectTitle} to ${latest.number}`);
    });
  };

  const handleToggle = async () => {
    if (!installedItem || running) return;
    setActionError("");
    try {
      await launcher.toggleContent(instance.id, kind, installedItem.file).finally(() => content.reload(false));
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  return (
    <div className={s.sideCard}>
      <div className={cs.detailCardHead}>
        <h2>{installedItem ? "Installed in instance" : "Add to instance"}</h2>
        {installedItem && (
          <Chip variant={installedItem.enabled ? "accent" : "default"}>
            {installedItem.enabled ? "Enabled" : "Disabled"}
          </Chip>
        )}
      </div>

      {p.error ? (
        <Banner message={`Could not load versions: ${p.error}`} onRetry={p.onRetry} />
      ) : !p.loading && !versions.length ? (
        <p className={s.note}>
          No compatible build found for Minecraft {instance.version} ({loaderLabel(instance)}).
        </p>
      ) : (
        <>
          {installedItem?.hasUpdate && latest && (!latestNeedsManualDownload || selectedVersion?.id !== latest.id) && (
            <div className={cs.updateCallout}>
              <div className={cs.updateCalloutText}>
                <b>Update available</b>
                <span className="mono">
                  {installedItem.versionNumber ?? installedVersion?.number ?? "Current"} → {latest.number}
                </span>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon="upgrade"
                loading={itemBusy}
                disabled={running}
                onClick={handleUpdateLatest}
              >
                {latestNeedsManualDownload ? "View update" : "Update"}
              </Button>
            </div>
          )}

          <Field label="Version" asLabel={false}>
            <Select
              label="Version"
              className={s.sideCardSelect}
              value={selectedVersion?.id ?? ""}
              onChange={onSelectVersion}
              disabled={running || itemBusy}
              placeholder="Loading…"
              options={versions.map((v) => ({
                value: v.id,
                label: v.number,
                hint:
                  v.id === installedVersion?.id
                    ? "installed"
                    : v.channel === "release"
                      ? dateLabel(v.published)
                      : v.channel,
              }))}
            />
          </Field>

          {selectedVersion && (
            <dl className={s.installFacts}>
              <dt>Instance</dt>
              <dd>{instance.name}</dd>
              <dt>Minecraft</dt>
              <dd className="mono">{selectedVersion.gameVersions.join(", ") || instance.version}</dd>
              {selectedVersion.loaders.length > 0 && (
                <>
                  <dt>Loaders</dt>
                  <dd>{loaderList(selectedVersion.loaders)}</dd>
                </>
              )}
              <dt>Released</dt>
              <dd>{dateLabel(selectedVersion.published)}</dd>
              {file && (
                <>
                  <dt>File size</dt>
                  <dd className="mono">{megabytes(file.size)}</dd>
                </>
              )}
            </dl>
          )}

          {selectedVersion && selectedVersion.channel !== "release" && (
            <p className={s.installNote}>
              <Icon name="science" />
              This is a {selectedVersion.channel} build and may be unstable.
            </p>
          )}

          {(actionError || (manual && content.error)) && (
            <Banner message={actionError || errorMessage(content.error)} onDismiss={actionError ? () => setActionError("") : undefined} />
          )}

          {manual ? (
            <>
              <p className={cx(s.note, cs.manualNote)}>
                Download <strong className="mono">{file.filename}</strong> in your browser.
                {installedItem && <> Then move <strong className="mono">{installedItem.file}</strong> out of <strong>{folder}</strong> as a backup.</>}
                {" "}Copy the downloaded file into <strong>{folder}</strong>{installedItem?.file.endsWith(".disabled") && (
                  <> with <code>.disabled</code> appended to its name</>
                )}, then select Refresh.
              </p>
              {downloadPage && (
                <Button variant="primary" size="lg" icon="open_in_new" disabled={itemBusy} onClick={() => runAction(() => openUrl(downloadPage))}>
                  {filePage ? "Open file page" : "Open project page"}
                </Button>
              )}
              <div className={cs.manualActions}>
                <Button size="sm" icon="folder_open" disabled={running || itemBusy} onClick={() => runAction(() => launcher.openInstanceDir(instance.id, folder))}>
                  Open folder
                </Button>
                <Button size="sm" icon="refresh" loading={itemBusy || content.identifying} onClick={() => runAction(content.reload)}>
                  Refresh
                </Button>
              </div>
            </>
          ) : (
            <Button
              variant={isSelectedInstalled ? "default" : "primary"}
              size="lg"
              icon={isSelectedInstalled ? "check" : installedItem ? "swap_horiz" : "download"}
              className={s.installBtn}
              disabled={!selectedVersion || isSelectedInstalled || running}
              loading={itemBusy}
              onClick={handleInstallOrSwitch}
            >
              {isSelectedInstalled
                ? `Installed (${selectedVersion?.number})`
                : installedItem
                  ? `Switch to ${selectedVersion?.number}`
                  : `Install ${selectedVersion?.number ?? ""}`}
            </Button>
          )}

          {installedItem && (
            <div className={cs.installedControls}>
              <label className={cs.installedToggle}>
                <span>Enabled in game</span>
                <Switch
                  label={`${installedItem.enabled ? "Disable" : "Enable"} ${label(installedItem)}`}
                  checked={installedItem.enabled}
                  disabled={running}
                  onChange={handleToggle}
                />
              </label>
              <Button
                variant="danger"
                size="sm"
                icon="delete"
                disabled={running}
                onClick={() => setRemoving(true)}
              >
                Remove from instance
              </Button>
            </div>
          )}

          {running && <p className={s.note}>Close the game to change or update installed content.</p>}
        </>
      )}

      <ConfirmDialog
        open={removing}
        title={`Remove ${projectTitle}?`}
        confirmLabel="Remove"
        danger
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          if (!installedItem) return;
          launcher
            .deleteContent(instance.id, kind, installedItem.file)
            .finally(content.reload)
            .then(() => {
              toast(`Removed ${projectTitle}`, "info");
            })
            .catch((e) => setActionError(errorMessage(e)));
        }}
      >
        <span className="mono">{installedItem?.file}</span> will be deleted from the instance.
      </ConfirmDialog>
    </div>
  );
}

function DependenciesCard({
  source,
  instance,
  version,
  manual,
  installedProjects,
  onOpenProject,
}: {
  source: SourceInfo;
  instance: Instance;
  version: Version;
  manual: boolean;
  installedProjects: Set<string>;
  onOpenProject?(target: ContentTarget): void;
}) {
  const reqIds = useMemo(
    () => [...new Set(version.dependencies.filter((d) => d.kind === "required" && d.projectId).map((d) => d.projectId!))],
    [version]
  );
  const deps = useQuery({
    queryKey: ["projects", source.id, reqIds],
    queryFn: () => sources.projects(source.id, reqIds),
    enabled: reqIds.length > 0,
  });

  if (!reqIds.length || !deps.data?.length) return null;

  return (
    <div className={s.sideCard}>
      <h2>Required dependencies</h2>
      <div className={cs.depList}>
        {deps.data.map((d) => {
          const isInstalled = installedProjects.has(d.id);
          return (
            <button
              key={d.id}
              className={cs.depItem}
              onClick={() =>
                onOpenProject
                  ? onOpenProject({
                      source: source.id,
                      kind: (d.kind === "resourcepack" || d.kind === "shader" ? d.kind : "mod") as ContentKind,
                      instanceId: instance.id,
                      project: { id: d.id, title: d.title, description: d.description, iconUrl: d.iconUrl },
                    })
                  : openUrl(d.url)
              }
            >
              <span className={s.packIcon}>{d.iconUrl ? <img src={d.iconUrl} alt="" loading="lazy" /> : <Icon name="extension" />}</span>
              <span className={cs.depText}>
                <b>{d.title}</b>
                <span>{isInstalled ? "Installed" : manual ? "Needs installation" : "Installed automatically"}</span>
              </span>
              {isInstalled && <Icon name="check_circle" fill className={cs.depCheck} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
