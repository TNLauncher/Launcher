import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelectedInstance } from "@/entities/launcher";
import { thumbnail, type Accessory } from "@/features/skin-preview";
import { launcher } from "@/shared/api/launcher";
import type { Accessories, AccessoryItem, AccessorySlot } from "@/shared/api/models";
import { Button, Icon, IconButton, Select } from "@/shared/ui";
import { accessorySlots, equip } from "./accessories";
import s from "./customization.module.css";

export type Models = Map<string, Accessory | null | undefined>;

export function ItemIcon({ model, color }: { model?: Accessory | null; color?: string }) {
  const src = useMemo(() => model && thumbnail({ ...model, color }), [model, color]);
  return src ? <img src={src} alt="" /> : <Icon name={model === null ? "hide_image" : "progress_activity"} spin={model !== null} />;
}

const title = (slot: string) => slot[0].toUpperCase() + slot.slice(1);
const hiddenBy: Partial<Record<AccessorySlot, string>> = {
  head: "helmet", chest: "chestplate", feet: "boots", legs: "leggings", back: "elytra", wings: "elytra",
};

export function AccessoriesPanel({ items, models, current, disabled, offline, retry, change, filter, setFilter, visible, more }: {
  items: AccessoryItem[]; models: Models; current: Accessories; disabled: boolean; offline: boolean;
  filter: "all" | AccessorySlot; setFilter(slot: "all" | AccessorySlot): void; visible: AccessoryItem[]; more?: () => void;
  retry(): void; change(next: Accessories, focus?: AccessorySlot): void;
}) {
  const instance = useSelectedInstance();
  const [undo, setUndo] = useState<{ before: Accessories; after: Accessories; message: string }>();
  const worn = accessorySlots.filter(slot => current[slot]);
  const support = useQuery({
    queryKey: ["supportsAccessories", instance?.id, instance?.version, instance?.loader, instance?.loaderVersion],
    queryFn: () => launcher.supportsAccessories(instance!.id),
    enabled: !!instance, staleTime: 0, retry: false, networkMode: "always",
  });
  return <>
    <div className={s.group}>
      {(offline || visible.some(i => models.get(i.id) === null)) && <div className={s.notice} role="status">
        {offline ? "Offline catalog. Reconnect to save accessory changes." : "Some models couldn’t load."}
        <Button size="sm" onClick={retry}>Retry</Button>
      </div>}
      <div className={s.notice}>
        <h2>Catalog</h2>
        <Select label="Accessory slot" value={filter} onChange={setFilter} options={[
          { value: "all", label: "All slots" },
          ...accessorySlots.map(value => ({ value, label: title(value), hint: String(items.filter(i => i.slot === value).length) })),
        ]} />
      </div>
      {visible.length ? <div className={s.catalog}>
        {visible.map(item => {
          const selected = current[item.slot]?.id === item.id;
          const model = models.get(item.id);
          return <button type="button" key={item.id} aria-pressed={selected} disabled={disabled || !model}
            onClick={() => {
              if (selected) return change(current, item.slot);
              const { next, replaced } = equip(current, item, items);
              setUndo(replaced.length ? { before: current, after: next, message: `${item.name} replaced ${replaced.join(", ")}.` } : undefined);
              change(next, item.slot);
            }}>
            <ItemIcon model={model} color={selected ? current[item.slot]?.color : undefined} />
            <span>{item.name}</span>
            <small>{model === null ? "Unavailable" : title(item.slot)}</small>
            {selected && <Icon name="check_circle" fill size={16} />}
          </button>;
        })}
      </div> : <span className={s.hint}>No items in this slot yet.</span>}
      {more && <Button size="sm" onClick={more}>Show more</Button>}
      {undo && undo.after === current && <div role="status" className={s.notice}>
        {undo.message}<Button size="sm" disabled={disabled} onClick={() => change(undo.before)}>Undo</Button>
      </div>}
    </div>
    <div className={s.group}>
      <h2>Equipped</h2>
      {!worn.length && <span className={s.hint}>Choose an item to try it on.</span>}
      {worn.map(slot => {
        const entry = current[slot]!;
        const item = items.find(i => i.id === entry.id && i.slot === slot);
        const label = item?.name ?? entry.id;
        const unavailable = !item || models.get(entry.id) === null;
        return <div key={slot} className={s.worn}>
          <div>{label}<small>{unavailable ? `${title(slot)} · Unavailable` :
            hiddenBy[slot] ? `Hidden by ${hiddenBy[slot]} in game` : title(slot)}</small></div>
          {item?.colorable && <input type="color" aria-label={label + " color"} title={label + " color"}
            disabled={disabled} value={entry.color ?? "#ffffff"} onChange={e =>
              change({ ...current, [slot]: { ...entry, color: e.target.value } })} />}
          <IconButton icon="close" label={"Remove " + label} disabled={disabled} onClick={() => {
            const next = { ...current };
            delete next[slot];
            change(next);
          }} />
        </div>;
      })}
      <span className={s.hint} role="status">{!instance ? "Select an instance to check accessory support."
        : support.isPending ? "Checking accessory support…"
        : support.isError ? "Couldn’t check accessory support for this instance."
        : support.data ? `${instance.name} supports accessories. Rejoin the world after applying changes.`
        : `You can save outfits, but accessories won’t appear in ${instance.name} with its current setup.`}</span>
    </div>
  </>;
}
