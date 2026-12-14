import { launcher } from "@/shared/api/launcher";
import type { World } from "@/shared/api/models";
import { useBlobUrl } from "@/shared/lib/useBlobUrl";
import { Icon } from "@/shared/ui";
import s from "./icon.module.css";

export function WorldIcon({ instanceId, world: w }: { instanceId: string; world: World }) {
  const src = useBlobUrl(w.icon ? `${instanceId}/${w.folder}/${w.played}` : null, () => launcher.worldIcon(instanceId, w.folder));
  return <span className={s.icon}>{src ? <img src={src} alt="" /> : <Icon name="public" />}</span>;
}
