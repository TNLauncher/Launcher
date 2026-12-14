import type { QueryClient } from "@tanstack/react-query";
import { launcher } from "@/shared/api/launcher";
import { toast } from "@/shared/ui";
import { errorMessage } from "@/shared/lib/format";
import { useLauncher } from "@/entities/launcher";
import type { ContentKind, ModFile } from "@/shared/api/models";

const KINDS: ContentKind[] = ["mod", "resourcepack", "shader"];
export const contentSignature = (files: ModFile[] = []) => JSON.stringify(files.map((file) => [file.file, file.size]));
export const contentQuery = (id: string, kind: ContentKind) => ({
  queryKey: ["content", id, kind] as const,
  queryFn: () => launcher.listContent(id, kind),
});

export async function reloadContent(qc: QueryClient, id: string, kinds: readonly ContentKind[] = KINDS, reidentify = true) {
  const lists = kinds.map(async (kind) => {
    const { queryKey } = contentQuery(id, kind);
    const identity = { queryKey: ["content-identify", id, kind] };
    const before = contentSignature(qc.getQueryData<ModFile[]>(queryKey));
    if (reidentify) {
      await qc.cancelQueries(identity);
      await qc.invalidateQueries({ ...identity, refetchType: "none" });
    }
    await qc.cancelQueries({ queryKey });
    await qc.invalidateQueries({ queryKey });
    // A changed signature already triggers its own lookup when the list observer switches keys.
    if (reidentify && before === contentSignature(qc.getQueryData<ModFile[]>(queryKey))) {
      await qc.refetchQueries({ ...identity, type: "active", stale: true });
    }
  });
  if (kinds.includes("mod")) {
    lists.push(useLauncher.getState().refresh().catch((error) => toast(errorMessage(error), "critical")));
  }
  await Promise.all(lists);
}
