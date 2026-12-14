import type { Accessories, AccessoryItem, AccessorySlot } from "@/shared/api/models";

export const accessorySlots: AccessorySlot[] = [
  "head", "face", "neck", "chest", "back", "wings", "hands", "waist", "legs", "feet", "tail", "shoulders",
];

export function sameAccessories(a: Accessories = {}, b: Accessories = {}) {
  return accessorySlots.every(slot => a[slot]?.id === b[slot]?.id && a[slot]?.color === b[slot]?.color);
}

export function equip(current: Accessories, item: AccessoryItem, items: AccessoryItem[]) {
  const next = { ...current };
  const replaced: string[] = [];
  for (const slot of accessorySlots) {
    const worn = current[slot];
    if (!worn || slot === item.slot) continue;
    const previous = items.find(i => i.id === worn.id);
    if (item.conflicts.includes(slot) || previous?.conflicts.includes(item.slot)
      || (slot === "wings" && item.slot === "back") || (slot === "back" && item.slot === "wings")) {
      delete next[slot];
      replaced.push(previous?.name ?? worn.id);
    }
  }
  next[item.slot] = { id: item.id };
  return { next, replaced };
}
