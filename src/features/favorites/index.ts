import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import { sources, type Hit, type ProjectKind } from "@/shared/api/sources";

/** Starred projects of one source and kind, newest first; `toggle` is stable. */
export function useFavorites(source: string, kind: ProjectKind) {
  const qc = useQueryClient();
  const all = useQuery({ queryKey: ["favorites"], queryFn: sources.listFavorites, staleTime: Infinity }).data;
  const hits = useMemo(() => (all ?? []).filter((f) => f.source === source && f.kind === kind).map((f) => f.hit), [all, source, kind]);
  const ids = useMemo(() => new Set(hits.map((h) => h.id)), [hits]);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const toggle = useCallback(
    (hit: Hit) => sources.setFavorite({ source, kind, hit }, !idsRef.current.has(hit.id)).then((list) => qc.setQueryData(["favorites"], list)),
    [qc, source, kind]
  );
  return { hits, ids, toggle };
}
