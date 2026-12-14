import type { ContentKind, Instance, Loader } from "@/shared/api/models";

export const LOADERS: Record<Loader, string> = { vanilla: "Vanilla", fabric: "Fabric", quilt: "Quilt", forge: "Forge", neoforge: "NeoForge", liteloader: "LiteLoader" };
/** Loader ids from a content source, which may name ones the launcher does not know. */
export const loaderList = (ids: string[]) => ids.map((l) => (LOADERS as Record<string, string>)[l] ?? l).join(", ");
export const LOADER_ICON: Record<Loader, string> = { vanilla: "deployed_code", fabric: "texture", quilt: "grid_view", forge: "construction", neoforge: "hardware", liteloader: "lightbulb" };
export function lastPlayed(ts: number): string {
  if (!ts) return "Never played";
  const s = Date.now() / 1000 - ts;
  if (s < 60) return "Played just now";
  if (s < 3600) return `Played ${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `Played ${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "Played yesterday";
  return `Played ${new Date(ts * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export const playTime = (sec: number) =>
  sec < 3600 ? `${Math.round(sec / 60)} min played` : `${(sec / 3600).toFixed(sec < 36000 ? 1 : 0)} h played`;

export const loaderLabel = (i: Instance) => (i.runtime ? `${i.runtime.name} ${i.runtime.version}` : i.loader === "vanilla" ? "Vanilla" : `${LOADERS[i.loader]} ${i.loaderVersion}`);
/** The loader's name, or the runtime's for instances a plugin's game runs. */
export const loaderName = (i: Instance) => i.runtime?.name ?? LOADERS[i.loader];
/** Icon of an instance without its own: its loader's, or a runtime's. */
export const loaderIcon = (i: Instance) => (i.runtime ? "rocket_launch" : LOADER_ICON[i.loader]);

export const CONTENT_KINDS: Record<ContentKind, { label: string; one: string; noun: string; icon: string; folder: string }> = {
  mod: { label: "Mods", one: "mod", noun: "mods", icon: "extension", folder: "mods" },
  resourcepack: { label: "Resource packs", one: "resource pack", noun: "resource packs", icon: "texture", folder: "resourcepacks" },
  shader: { label: "Shaders", one: "shader", noun: "shaders", icon: "wb_twilight", folder: "shaderpacks" },
};
