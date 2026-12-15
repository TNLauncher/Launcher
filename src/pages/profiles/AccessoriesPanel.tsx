import { useMemo, useRef } from "react";
import { thumbnail, type Accessory } from "@/features/skin-preview";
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

export function AccessoriesPanel({ items, models, current, disabled, change, filter, setFilter, visible, more }: {
  items: AccessoryItem[]; models: Models; current: Accessories; disabled: boolean;
  filter: "all" | AccessorySlot; setFilter(slot: "all" | AccessorySlot): void; visible: AccessoryItem[]; more?: () => void;
  change(next: Accessories, message?: string, focus?: AccessorySlot): void;
}) {
  const worn = accessorySlots.filter(slot => current[slot]);
  const grid = useRef<HTMLDivElement>(null);
  return <>
    <div className={s.notice}>
      <h2>Catalog</h2>
      {more && <Button variant="link" onClick={() => {
        more();
        requestAnimationFrame(() => grid.current?.children[visible.length]?.scrollIntoView({ block: "nearest" }));
      }}>Show more</Button>}
      <Select label="Accessory slot" value={filter} onChange={setFilter} options={[
        { value: "all", label: "All slots" },
        ...accessorySlots.filter(value => value === filter || items.some(i => i.slot === value))
          .map(value => ({ value, label: title(value), hint: String(items.filter(i => i.slot === value).length) })),
      ]} />
    </div>
    <div className={s.list} key={filter}>
      {visible.length ? <div ref={grid} className={s.catalog}>
        {visible.map(item => {
          const selected = current[item.slot]?.id === item.id;
          const model = models.get(item.id);
          return <button type="button" key={item.id} aria-pressed={selected} disabled={disabled || !model}
            onClick={() => {
              if (selected) return change(current, undefined, item.slot);
              const { next, replaced } = equip(current, item, items);
              change(next, replaced.length ? `${item.name} replaced ${replaced.join(", ")}.` : undefined, item.slot);
            }}>
            <ItemIcon model={model} color={selected ? current[item.slot]?.color : undefined} />
            <span>{item.name}</span>
            <small>{model === null ? "Unavailable" : title(item.slot)}</small>
            {selected && <Icon name="check_circle" fill size={16} />}
          </button>;
        })}
      </div> : <span className={s.hint}>No items in this slot yet.</span>}
    </div>
    {worn.length > 0 && <div className={s.equipped} role="group" aria-label="Equipped">
      <h2>Equipped</h2>
      <div>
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
              change(next, `Removed ${label}.`);
            }} />
          </div>;
        })}
      </div>
    </div>}
  </>;
}
