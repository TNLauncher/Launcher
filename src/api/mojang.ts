import { queryOptions } from "@tanstack/react-query";
import { launcher } from "./launcher";

interface ManifestVersion {
  id: string;
  type: "release" | "snapshot" | "old_beta" | "old_alpha";
}

export interface PatchNote {
  title: string;
  version: string;
  date: string;
}

export const gameVersionsQuery = queryOptions({
  queryKey: ["game-versions"],
  queryFn: () => launcher
    .fetchJson<{ versions: ManifestVersion[] }>("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
    .then((m) => m.versions),
  staleTime: Infinity,
  gcTime: Infinity,
});

export async function getPatchNotes(limit = 3): Promise<PatchNote[]> {
  const data = await launcher.fetchJson<{ entries: PatchNote[] }>("https://launchercontent.mojang.com/v2/javaPatchNotes.json");
  return data.entries.slice(0, limit);
}
