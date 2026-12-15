import type { Accessories, AccessoryItem, AccessorySlot, Outfit, WardrobeSlot } from "@/shared/api/models";

export const accessorySlots: AccessorySlot[] = [
  "head", "face", "neck", "chest", "back", "wings", "hands", "waist", "legs", "feet", "tail", "shoulders", "pets",
];

export function sameAccessories(a: Accessories = {}, b: Accessories = {}) {
  return accessorySlots.every(slot => a[slot]?.id === b[slot]?.id && a[slot]?.color === b[slot]?.color);
}

export function outfitForSlot(look: Outfit, target: WardrobeSlot | undefined, name: string, editable: boolean): Outfit | undefined {
  const { skin, cape, elytra, slim, accessories = {} } = look;
  // Omitting accessories preserves the destination, which can differ from what is worn.
  const changed = !sameAccessories(accessories, target?.accessories);
  if (target?.unavailable || (changed && !editable)) return;
  return { name: name.trim(), skin, cape, elytra, slim, ...(changed && { accessories }) };
}

export function catalogOrder(items: AccessoryItem[]) {
  const first = new Map<AccessorySlot, AccessoryItem>();
  const rest: AccessoryItem[] = [];
  for (const item of items) {
    if (first.has(item.slot)) rest.push(item);
    else first.set(item.slot, item);
  }
  return [...first.values(), ...rest];
}

export function equip(current: Accessories, item: AccessoryItem, items: AccessoryItem[]) {
  const next = { ...current };
  const replaced: string[] = [];
  for (const slot of accessorySlots) {
    const worn = current[slot];
    if (!worn) continue;
    const previous = items.find(i => i.id === worn.id);
    if (slot === item.slot || item.conflicts.includes(slot) || previous?.conflicts.includes(item.slot)
      || (slot === "wings" && item.slot === "back") || (slot === "back" && item.slot === "wings")) {
      delete next[slot];
      replaced.push(previous?.name ?? worn.id);
    }
  }
  next[item.slot] = { id: item.id };
  return { next, replaced };
}
