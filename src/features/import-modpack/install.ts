import { useLauncher } from "@/entities/launcher";
import { launcher } from "@/shared/api/launcher";
import { sources, type Version } from "@/shared/api/sources";
import { BackendError } from "@/shared/api/ipc";
import type { ImportProgress, Instance } from "@/shared/api/models";
import { toast } from "@/shared/ui";
import { errorMessage } from "@/shared/lib/format";
import { imports, type PackHit, type PendingImport } from "./imports";

export const startImport = (source: string, pack: PackHit, version?: Version) =>
  runImport({ source, projectId: pack.id, title: pack.title, iconUrl: pack.iconUrl, version, error: "" }, (onProgress) =>
    sources.importModpack(source, pack.id, version?.id, onProgress)
  );

export const startFileImport = (path: string) =>
  runImport({ source: "", projectId: path, title: path.split(/[\\/]/).pop() ?? path, iconUrl: null, file: true, error: "" }, (onProgress) =>
    launcher.importModpackFile(path, onProgress)
  );

/** Runs an install in the background, its state in `./imports`; one already running for the same key is ignored. */
async function runImport(pending: PendingImport, run: (onProgress: (p: ImportProgress) => void) => Promise<Instance>) {
  const id = pending.projectId;
  if (imports.has(id)) return;
  imports.start(pending);
  try {
    const inst = await run((p) => imports.progress(id, p));
    const { select, refresh } = useLauncher.getState();
    select(inst.id);
    await refresh().catch((error) => toast(errorMessage(error), "critical"));
    imports.dismiss(id);
    toast(`${inst.name} is ready to play`);
  } catch (e) {
    if (e instanceof BackendError && e.kind === "cancelled") imports.dismiss(id);
    else imports.fail(id, errorMessage(e));
  }
}
