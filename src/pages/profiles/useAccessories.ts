import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useSelectedInstance } from "@/entities/launcher";
import { decodeAccessory } from "@/features/skin-preview";
import { BackendError } from "@/shared/api/ipc";
import { launcher } from "@/shared/api/launcher";
import type { Accessories, AccessorySlot, Outfit, WardrobeSlot } from "@/shared/api/models";
import { accessorySlots, catalogOrder, equip } from "./accessories";
import type { Models } from "./AccessoriesPanel";

export const covers = (slot: AccessorySlot) => slot === "wings" || slot === "back";
export const miniSlots = (row: Outfit) => accessorySlots.filter(k => row.accessories?.[k]).slice(0, 3);

export function useAccessories(id: string, supports: boolean, rows: WardrobeSlot[], currentItems: Accessories,
  showItems: boolean, elytra: boolean, previewId?: string, outfit?: Outfit) {
  const catalog = useQuery({
    queryKey: ["accessoryCatalog", id], queryFn: () => launcher.accessoryCatalog(id),
    enabled: supports, staleTime: 0, retry: false, networkMode: "always",
  });
  const legacy = catalog.error instanceof BackendError && catalog.error.kind === "unsupported";
  const hasCatalog = supports && !legacy;
  const index = hasCatalog ? catalog.data : undefined;
  const editable = !!index && !index.offline && catalog.isSuccess && !catalog.isFetching;
  const [category, setFilter] = useState<"all" | AccessorySlot>("all");
  const [limit, setLimit] = useState(6);
  const items = index?.items ?? [];
  const filter = items.some(item => item.slot === category) ? category : "all";
  const filtered = filter === "all" ? catalogOrder(items) : items.filter(item => item.slot === filter);
  const visible = filtered.slice(0, limit);
  const needed = new Set(rows.flatMap(row => miniSlots(row).map(slot => row.accessories![slot]!.id)));
  for (const look of [rows.find(row => !row.slot), outfit]) {
    for (const entry of Object.values(look?.accessories ?? {})) needed.add(entry.id);
  }
  if (showItems) visible.forEach(item => needed.add(item.id));
  const requested = items.filter(item => currentItems[item.slot]?.id === item.id || needed.has(item.id));
  const results = useQueries({ queries: requested.map(item => ({
    queryKey: ["accessoryModel", id, item.id, item.sha256],
    queryFn: async () => decodeAccessory(await launcher.accessoryModel(id, item.id)),
    staleTime: Infinity, retry: false, networkMode: "always" as const,
  })) });
  const models: Models = new Map(requested.map((item, i) => [item.id, results[i].isError ? null : results[i].data]));
  const candidate = editable && showItems && visible.find(item => item.id === previewId && models.get(item.id));
  const previewBack = candidate && covers(candidate.slot);
  const trial = candidate ? equip(currentItems, candidate, items) : undefined;
  const displayed = trial?.next ?? (outfit ? outfit.accessories ?? {} : currentItems);
  const equipped = items.filter(item => displayed[item.slot]?.id === item.id && models.get(item.id));
  const covered = equipped.some(item => covers(item.slot));
  const accessories = equipped.filter(item => !elytra || previewBack || !covers(item.slot)).map(item =>
    ({ ...models.get(item.id)!, slot: item.slot, name: item.name, id: item.id, color: displayed[item.slot]?.color }));
  const itemCount = Object.keys(currentItems).length;
  const incomplete = equipped.length < Object.keys(displayed).length;
  const failedModel = results.some(result => result.isError);
  const catalogIssue = !hasCatalog ? "" : catalog.isError ? "Accessory catalog unavailable." :
    index?.offline ? "Offline catalog. Reconnect to edit accessories." : failedModel ? "Some models couldn’t load." : "";
  const instance = useSelectedInstance();
  const showSupport = hasCatalog && (showItems || itemCount > 0);
  const support = useQuery({
    queryKey: ["supportsAccessories", instance?.id, instance?.version, instance?.loader, instance?.loaderVersion],
    queryFn: () => launcher.supportsAccessories(instance!.id),
    enabled: showSupport && !!instance, staleTime: 0, retry: false, networkMode: "always",
  });
  const compatibility = !showSupport ? "" : !instance ? "Select an instance to check compatibility." :
    support.isPending ? "Checking accessory support…" : support.isError ? "Couldn’t check accessory support." :
    support.data ? `Accessories supported in ${instance.name}.` : `Applies to your account. Hidden in ${instance.name}.`;

  function retry(sync = false) {
    if (sync || catalog.isError || index?.offline) void catalog.refetch();
    results.forEach(result => { if (result.isError) void result.refetch(); });
    if (support.isError) void support.refetch();
  }

  return {
    available: hasCatalog, loaded: !!index, isFetching: catalog.isFetching, issue: catalogIssue, retry,
    trial, candidate, previewBack, editable, models, covered, accessories, incomplete, compatibility, unsupported: support.data === false,
    appliedMessage: showSupport && !support.data ? `Outfit applied. ${instance && support.isPending ? "Check support before rejoining." : compatibility}`
      : "Outfit applied. Rejoin to refresh in-game.",
    panel: {
      items, visible, filter,
      setFilter(slot: "all" | AccessorySlot) { setFilter(slot); setLimit(6); },
      more: filtered.length > limit ? () => setLimit(limit + 6) : undefined,
    },
  };
}
