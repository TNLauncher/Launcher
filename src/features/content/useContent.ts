import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { sources, type ProjectSummary, type Version } from "@/api/sources";
import { toast } from "@/components/ui";
import { useSource } from "@/hooks/useSource";
import { errorMessage, plural } from "@/lib/format";
import type { ContentKind, Instance, ModFile } from "@/types";
import { contentQuery, contentSignature, reloadContent } from "./contentQueries";

export interface ContentItem extends ModFile {
  /** Set when the content source recognises the file by its hash. */
  project?: ProjectSummary;
  versionNumber?: string;
  /** Compatible versions available on the content source for this instance, newest first. */
  versions?: Version[];
  /** Currently installed version object when matched against `versions`. */
  currentVersion?: Version;
  /** Newest compatible version on the source. */
  latestVersion?: Version;
  /** True when `latestVersion` is newer than the installed build. */
  hasUpdate?: boolean;
}

/** One pending update, as listed in the update dialog. */
export interface UpdateCandidate {
  kind: ContentKind;
  file: string;
  project: ProjectSummary;
  /** Installed version number, when known. */
  from?: string;
  to: Version;
}

export const candidateKey = (c: { kind: ContentKind; file: string }) => `${c.kind}:${c.file}`;

const stripDisabled = (file: string) => file.replace(/\.disabled$/, "");

/** Matches an installed file against the source's version list for its project. */
export function matchInstalledVersion(file: string, versionNumber: string | undefined, versions: Version[]): Version | undefined {
  const plain = stripDisabled(file);
  const hasFile = (version: Version) => version.files.some((f) => f.filename === plain);
  const matchesVersion = (version: Version) => version.number === versionNumber || version.name === versionNumber;
  const byFile = versions.find(hasFile);
  if (!versionNumber || (byFile && matchesVersion(byFile))) return byFile;
  // Some projects reuse a filename across releases. The source's hash match can distinguish them.
  return versions.find((version) => matchesVersion(version) && (!byFile || hasFile(version))) ?? byFile;
}

const versionQueue: (() => void)[] = [];
let activeVersionRequests = 0;

/** Cap calls across the list, bulk checks and detail so a modpack cannot flood the plugin bridge. */
export async function fetchCompatibleVersions(source: string, project: string, kind: ContentKind, gameVersion: string, loader: string, signal?: AbortSignal): Promise<Version[]> {
  if (signal?.aborted) throw signal.reason;
  if (activeVersionRequests < 8) activeVersionRequests++;
  else await new Promise<void>((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    };
    const cancel = () => {
      versionQueue.splice(versionQueue.indexOf(start), 1);
      reject(signal?.reason);
    };
    versionQueue.push(start);
    signal?.addEventListener("abort", cancel, { once: true });
  });
  try {
    if (signal?.aborted) throw signal.reason;
    const list = await sources.versions(source, project, { kind, gameVersion, loader });
    if (signal?.aborted) throw signal.reason;
    return list.length || kind === "mod" ? list : await sources.versions(source, project, { kind, loader });
  } finally {
    const next = versionQueue.shift();
    if (next) next();
    else activeVersionRequests--;
  }
}

/**
 * Files of one kind in an instance, enriched with their project and available versions on the content source.
 * The backend hashes the files and asks the source; cached on the file list's names and sizes.
 */
export function useContent(instance: Instance, kind: ContentKind, source: string | undefined, identify: boolean) {
  const instanceId = instance.id;
  const qc = useQueryClient();
  const [busyFiles, setBusyFiles] = useState<Set<string>>(() => new Set());
  const [updatingAll, setUpdatingAll] = useState(false);

  const files = useQuery(contentQuery(instanceId, kind));

  const signature = useMemo(() => contentSignature(files.data), [files.data]);
  const known = useQuery({
    queryKey: ["content-identify", instanceId, kind, source, signature],
    queryFn: () => sources.identifyContent(source!, instanceId, kind),
    enabled: identify && !!source && !!files.data?.length,
    staleTime: Infinity,
  });

  const projectIds = useMemo(() => {
    if (!known.data) return [];
    return [...new Set(Object.values(known.data).map((k) => k.project.id))].sort();
  }, [known.data]);

  // One lookup per project: combined (and structurally shared), so a fetch flag flipping on one of hundreds
  // doesn't re-render the list, and each answer rebuilds it once.
  const combine = useCallback(
    (results: { data?: Version[]; isFetching: boolean }[]) => ({
      versionsByProject: Object.fromEntries(projectIds.flatMap((pid, i) => (results[i]?.data ? [[pid, results[i].data]] : []))) as Record<string, Version[]>,
      checkingVersions: results.some((q) => q.isFetching),
    }),
    [projectIds]
  );
  const { versionsByProject, checkingVersions } = useQueries({
    queries: identify && source ? projectIds.map((pid) => ({
      queryKey: ["content-versions", source, pid, kind, instance.version, instance.loader],
      queryFn: ({ signal }) => fetchCompatibleVersions(source, pid, kind, instance.version, instance.loader, signal),
      staleTime: 5 * 60_000,
    })) : [],
    combine,
  });

  const baseItems = useMemo<ContentItem[] | undefined>(() => files.data?.map<ContentItem>((file) => ({
    ...file,
    project: known.data?.[file.file]?.project,
    versionNumber: known.data?.[file.file]?.versionNumber,
  })).sort((a, b) => label(a).localeCompare(label(b))), [files.data, known.data]);

  // Version lookups arrive independently. Keep the existing row object for every unchanged lookup.
  const enriched = useMemo(() => new WeakMap<ContentItem, { versions: Version[]; item: ContentItem }>(), [baseItems]);
  const items = useMemo(() => baseItems?.map((base) => {
    const versions = base.project && versionsByProject[base.project.id];
    if (!versions?.length) return base;
    const cached = enriched.get(base);
    if (cached?.versions === versions) return cached.item;
    const currentVersion = matchInstalledVersion(base.file, base.versionNumber, versions);
    const latestVersion = versions[0];
    const hasUpdate = currentVersion
      ? latestVersion.id !== currentVersion.id
      : latestVersion.number !== base.versionNumber && !latestVersion.files.some((f) => f.filename === stripDisabled(base.file));
    const item = { ...base, versions, currentVersion, latestVersion, hasUpdate };
    enriched.set(base, { versions, item });
    return item;
  }), [baseItems, versionsByProject, enriched]);

  const installedProjects = useMemo(() => new Set(baseItems?.flatMap((i) => (i.project ? [i.project.id] : []))), [baseItems]);
  const installedRef = useRef(installedProjects);
  installedRef.current = installedProjects;

  const updatableItems = useMemo(() => (items ?? []).filter((i) => i.hasUpdate && i.project && i.latestVersion), [items]);

  const reload = useCallback((reidentify = true) => reloadContent(qc, instanceId, [kind], reidentify), [qc, instanceId, kind]);

  const switchVersion = useCallback(
    async (item: ContentItem, versionId: string) => {
      if (!source || !item.project) return;
      setBusyFiles((prev) => new Set(prev).add(item.file));
      try {
        await sources.installContent(source, instanceId, kind, item.project.id, [...installedRef.current], {
          version: versionId,
          replace: item.file,
        });
      } finally {
        await reload();
        setBusyFiles((prev) => {
          const next = new Set(prev);
          next.delete(item.file);
          return next;
        });
      }
    },
    [source, instanceId, kind, reload]
  );

  const updateItem = useCallback(
    async (item: ContentItem) => {
      if (!item.latestVersion) return;
      await switchVersion(item, item.latestVersion.id);
    },
    [switchVersion]
  );

  const candidates = useMemo<UpdateCandidate[]>(
    () => updatableItems.map((i) => ({ kind, file: i.file, project: i.project!, from: i.currentVersion?.number ?? i.versionNumber, to: i.latestVersion! })),
    [updatableItems, kind]
  );

  /** Updates the given files, or every outdated one. */
  const updateAll = useCallback(async (only?: Set<string>) => {
    const picked = only ? updatableItems.filter((i) => only.has(i.file)) : updatableItems;
    if (!source || !picked.length) return 0;
    setUpdatingAll(true);
    let count = 0;
    try {
      for (const item of picked) {
        if (!item.project || !item.latestVersion) continue;
        setBusyFiles((prev) => new Set(prev).add(item.file));
        try {
          await sources.installContent(source, instanceId, kind, item.project.id, [...installedRef.current], {
            version: item.latestVersion.id,
            replace: item.file,
          });
          count++;
        } finally {
          setBusyFiles((prev) => {
            const next = new Set(prev);
            next.delete(item.file);
            return next;
          });
        }
      }
      return count;
    } finally {
      await reload();
      setUpdatingAll(false);
    }
  }, [source, updatableItems, instanceId, kind, reload]);

  return {
    items,
    error: files.error,
    /** Still matching files against the source; names fall back to file names meanwhile. */
    identifying: known.isFetching,
    checkingVersions,
    installedProjects,
    updatableCount: updatableItems.length,
    candidates,
    busyFiles,
    updatingAll,
    switchVersion,
    updateItem,
    updateAll,
    reload,
  };
}

/**
 * Checks all content (mods, resource packs, shaders) of an instance for updates, lists them for review, then installs the picked ones.
 * Works both when panes are already loaded and on-demand from the instance header.
 */
export function useInstanceBulkUpdate(instance: Instance) {
  const qc = useQueryClient();
  const source = useSource()?.id;
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<UpdateCandidate[] | null>(null);
  const installedByKind = useRef(new Map<ContentKind, string[]>());

  const check = useCallback(async () => {
    if (!source || checking || busy) return;
    setChecking(true);
    try {
      const kinds: ContentKind[] = instance.loader === "vanilla" ? ["resourcepack"] : ["mod", "resourcepack", "shader"];
      const found: UpdateCandidate[] = [];

      for (const kind of kinds) {
        const fileList = await qc.fetchQuery({
          ...contentQuery(instance.id, kind),
        });
        if (!fileList.length) continue;

        const sig = contentSignature(fileList);
        const identified = await qc.fetchQuery({
          queryKey: ["content-identify", instance.id, kind, source, sig],
          queryFn: () => sources.identifyContent(source, instance.id, kind),
          staleTime: Infinity,
        });

        installedByKind.current.set(kind, [...new Set(Object.values(identified).map((k) => k.project.id))]);
        await Promise.all(
          fileList.map(async (f) => {
            const k = identified[f.file];
            if (!k) return;
            const versions = await qc.fetchQuery({
              queryKey: ["content-versions", source, k.project.id, kind, instance.version, instance.loader],
              queryFn: () => fetchCompatibleVersions(source, k.project.id, kind, instance.version, instance.loader),
              staleTime: 5 * 60_000,
            });
            const latest = versions[0];
            if (!latest) return;
            const current = matchInstalledVersion(f.file, k.versionNumber, versions);
            const plain = stripDisabled(f.file);
            const needsUpdate = current
              ? latest.id !== current.id
              : latest.number !== k.versionNumber && !latest.files.some((vf) => vf.filename === plain);
            if (needsUpdate) found.push({ kind, file: f.file, project: k.project, from: current?.number ?? k.versionNumber, to: latest });
          })
        );
      }

      if (found.length) {
        setCandidates(found.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.project.title.localeCompare(b.project.title)));
      } else {
        toast(`All mods, resource packs and shaders are up to date`, "info");
      }
    } catch (e) {
      toast(`Couldn't check for updates: ${errorMessage(e)}`, "critical");
    } finally {
      setChecking(false);
    }
  }, [source, checking, busy, instance, qc]);

  const apply = useCallback(
    async (picked: UpdateCandidate[]) => {
      setCandidates(null);
      if (!source || !picked.length) return;
      setBusy(true);
      let updated = 0;
      try {
        for (const c of picked) {
          await sources.installContent(source, instance.id, c.kind, c.project.id, installedByKind.current.get(c.kind) ?? [], {
            version: c.to.id,
            replace: c.file,
          });
          updated++;
        }
        toast(`Updated ${plural(updated, "item")} in ${instance.name}`);
      } catch (e) {
        toast(`Update failed${updated ? ` after ${plural(updated, "item")}` : ""}: ${errorMessage(e)}`, "critical");
      } finally {
        await reloadContent(qc, instance.id, [...new Set(picked.map((c) => c.kind))]);
        setBusy(false);
      }
    },
    [source, instance, qc]
  );

  const dismiss = useCallback(() => setCandidates(null), []);

  return { checking, busy, canUpdate: !!source, candidates, check, apply, dismiss };
}

/** What to call a file: its project title, else the file name without extensions. */
export const label = (i: ContentItem) => i.project?.title ?? i.file.replace(/\.(jar|zip)(\.disabled)?$/, "");
