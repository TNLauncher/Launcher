import { useCallback, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type Dispatch, type SetStateAction, type WheelEvent } from "react";
import { thumbnail, type Accessory } from "@/features/skin-preview";
import type { Accessories, AccessoryItem, AccessorySlot } from "@/shared/api/models";
import { Button, Icon, IconButton, Pill, PillGroup } from "@/shared/ui";
import { accessorySlots, equip } from "./accessories";
import s from "./customization.module.css";

export type Models = Map<string, Accessory | null | undefined>;

export function ItemIcon({ model, color }: { model?: Accessory | null; color?: string }) {
  const src = useMemo(() => model && thumbnail({ ...model, color }), [model, color]);
  return src ? <img src={src} alt="" /> : <Icon name={model === null ? "hide_image" : "progress_activity"} spin={model !== null} />;
}

type TryOn = Dispatch<SetStateAction<string | number | undefined>>;

export function scrollStrip(e: WheelEvent<HTMLDivElement>) {
  if (!e.deltaX && !e.shiftKey && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY;
}

export function TryButton({ preview, candidate, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  preview: TryOn; candidate?: string | number;
}) {
  const timer = useRef<number>(undefined);
  const clearTimer = useCallback(() => window.clearTimeout(timer.current), []);
  const cancel = () => {
    clearTimer();
    window.removeEventListener("blur", clearTimer);
    preview(current => current === candidate ? undefined : current);
  };
  useEffect(() => cancel, [candidate, props.disabled, preview]);
  return <button type="button" {...props}
    onPointerEnter={e => {
      if (props.disabled || candidate == null || e.pointerType === "touch") return;
      window.addEventListener("blur", clearTimer, { once: true });
      timer.current = window.setTimeout(() => preview(candidate), 180);
    }}
    onPointerLeave={cancel}
    onFocus={e => { if (e.currentTarget.matches(":focus-visible")) preview(candidate); }}
    onBlur={cancel}
    onKeyDown={e => { if (e.key === "Escape") cancel(); }}
    onClick={e => { cancel(); onClick?.(e); }} />;
}

const title = (slot: string) => slot[0].toUpperCase() + slot.slice(1);
const icons: Record<AccessorySlot | "all", string> = {
  all: "grid_view", head: "crown", face: "eyeglasses", neck: "diamond", chest: "apparel", back: "backpack",
  wings: "flight", hands: "pan_tool", waist: "straighten", legs: "accessibility", feet: "footprint",
  tail: "gesture", shoulders: "fitness_center", pets: "pets",
};
export const hiddenBy: Partial<Record<AccessorySlot, string>> = {
  head: "helmet", chest: "chestplate", feet: "boots", legs: "leggings", back: "elytra", wings: "elytra",
};

type ItemControls = {
  disabled: boolean;
  remove(slot: AccessorySlot, name: string): void;
  tint(slot: AccessorySlot, color: string): void;
};

export function ItemActions({ slot, label, color, disabled, remove, tint }: ItemControls & {
  slot: AccessorySlot; label: string; color?: string;
}) {
  return <>
    {color && <input type="color" aria-label={label + " color"} title={label + " color"}
      disabled={disabled} value={color} onChange={e => tint(slot, e.target.value)} />}
    <Button size="sm" aria-label={"Remove " + label} disabled={disabled} onClick={() => remove(slot, label)}>Remove</Button>
  </>;
}

export function AccessoriesPanel({ items, models, current, disabled, change, filter, setFilter, visible, more, preview,
  remove, tint, focused, pick }: ItemControls & {
  focused?: string; pick(id: string, trigger: HTMLButtonElement): boolean;
  items: AccessoryItem[]; models: Models; current: Accessories; preview: TryOn;
  filter: "all" | AccessorySlot; setFilter(slot: "all" | AccessorySlot): void; visible: AccessoryItem[]; more?: () => void;
  change(next: Accessories, message?: string, focus?: AccessorySlot): void;
}) {
  const worn = accessorySlots.filter(slot => current[slot]);
  const [detail, setDetail] = useState<AccessorySlot>();
  const strip = useRef<HTMLDivElement>(null);
  const closeDetail = () => {
    setDetail(undefined);
    requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>(`[data-slot="${detail}"]`)?.focus());
  };
  const entry = detail && current[detail];
  const item = entry && items.find(i => i.id === entry.id && i.slot === detail);
  const label = item?.name ?? entry?.id;
  const grid = useRef<HTMLDivElement>(null);
  const categories = ["all" as const, ...accessorySlots.filter(slot => items.some(i => i.slot === slot))];
  const index = categories.indexOf(filter);
  const scrollable = categories.length > 5;
  const filters = useRef<HTMLDivElement>(null);
  useEffect(() => {
    filters.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [filter]);
  return <>
    <div className={s.filters} ref={filters}>
      {scrollable && <IconButton icon="chevron_left" label="Previous category" disabled={index <= 0}
        onClick={() => setFilter(categories[index - 1])} />}
      <PillGroup label="Accessory slot" className={scrollable ? undefined : s.categories}>
        {categories.map(slot => <Pill key={slot} icon={icons[slot]} title={title(slot)} aria-label={title(slot)} pressed={filter === slot}
          onClick={() => setFilter(slot)}><span>{title(slot)}</span></Pill>)}
      </PillGroup>
      {scrollable && <IconButton icon="chevron_right" label="Next category" disabled={index === categories.length - 1}
        onClick={() => setFilter(categories[index + 1])} />}
    </div>
    <div className={s.list} key={filter}>
      {visible.length ? <div ref={grid} className={s.catalog}>
        {visible.map(item => {
          const selected = current[item.slot]?.id === item.id;
          const model = models.get(item.id);
          return <TryButton key={item.id} className="sheen" data-focused={focused === item.id || undefined} title={selected ? "Remove " + item.name : item.name} aria-pressed={selected}
            preview={preview} candidate={selected ? undefined : item.id} disabled={disabled || (!selected && !model)}
            onClick={() => {
              setDetail(undefined);
              if (selected) return remove(item.slot, item.name);
              const { next, replaced } = equip(current, item, items);
              change(next, replaced.length ? `${item.name} replaced ${replaced.join(", ")}.` : undefined, item.slot);
            }}>
            <ItemIcon model={model} color={selected ? current[item.slot]?.color : undefined} />
            <span>{item.name}</span>
            {(model === null || filter === "all") && <small>{model === null ? "Unavailable" : title(item.slot)}</small>}
            {selected && <Icon name="check_circle" fill size={16} />}
          </TryButton>;
        })}
      </div> : <span className={s.hint}>No items in this slot yet.</span>}
      {more && <Button variant="link" onClick={() => {
        more();
        requestAnimationFrame(() => grid.current?.children[visible.length]?.scrollIntoView({ block: "nearest" }));
      }}>Show more</Button>}
    </div>
    {worn.length > 0 && <div className={s.equipped} role="group" aria-label="Equipped"
      onKeyDown={e => { if (e.key === "Escape" && detail) closeDetail(); }}>
      {entry && detail && !focused ? <>
        <IconButton autoFocus icon="arrow_back" label="Back to equipped items" onClick={closeDetail} />
        <div className={s.description} title={label}>{label}<small>{!item || models.get(entry.id) === null
          ? `${title(detail)} · Unavailable` : hiddenBy[detail] ? `Hidden by ${hiddenBy[detail]} in game` : title(detail)}</small></div>
        <ItemActions slot={detail} label={label ?? entry.id} disabled={disabled} tint={tint}
          color={item?.colorable ? entry.color ?? "#ffffff" : undefined}
          remove={(slot, name) => { setDetail(undefined); remove(slot, name); }} />
      </> : <>
        <h2>Equipped <span className={s.hint}>{worn.length}</span></h2>
        <div ref={strip} className={s.strip} onWheel={scrollStrip}>
          {worn.map(slot => {
            const entry = current[slot]!;
            const item = items.find(i => i.id === entry.id && i.slot === slot);
            const label = item?.name ?? entry.id;
            return <button key={slot} data-slot={slot} type="button" title={label} aria-label={"Edit " + label}
              aria-pressed={focused === entry.id}
              onClick={e => setDetail(pick(entry.id, e.currentTarget) ? undefined : slot)}>
              <ItemIcon model={item ? models.get(entry.id) : null} color={entry.color} />
            </button>;
          })}
        </div>
      </>}
    </div>}
  </>;
}
