import { contextActions } from "@/components/ui/ContextMenu";
import { useQuery } from "@tanstack/react-query";
import { lazy, memo, Suspense, useCallback, useMemo, useRef } from "react";
import { gameVersionsQuery } from "@/api/mojang";
import { sources, type Hit, type SourceInfo } from "@/api/sources";
import { View } from "@/components/layout/View";
import { Banner, Button, Chip, EmptyState, Icon, IconButton, Loading, Pill, PillGroup, SearchInput, Select, Skeleton } from "@/components/ui";
import { cx } from "@/lib/cx";
import { useDebounced } from "@/hooks/useDebounced";
import { useFavorites, usePlugins, useSource } from "@/hooks/useSource";
import { SourcePicker } from "@/plugins/SourcePicker";
import { ago, compact, errorMessage, LOADERS } from "@/lib/format";
import { useInstalling } from "@/store/imports";
import { useRouteState, useUi } from "@/store/UiContext";
import s from "./modpacks.module.css";

/** Loaders the launcher can run modpacks on. */
const PACK_LOADERS = ["fabric", "quilt", "forge", "neoforge"] as const;
type PackLoader = "" | (typeof PACK_LOADERS)[number];
const LOADER_PILLS: [PackLoader, string][] = [["", "Any"], ...PACK_LOADERS.map((l): [PackLoader, string] => [l, LOADERS[l]])];
const PACK_PAGE = 20;
const NO_CATEGORIES: string[] = [];

// The detail page drags in marked + DOMPurify (most of this view's weight): load it when a pack is about to open.
const loadDetail = () => import("./PackDetail");
const PackDetail = lazy(() => loadDetail().then((m) => ({ default: m.PackDetail })));

export const packColor = (c: number | null) => (c == null ? undefined : `#${c.toString(16).padStart(6, "0")}`);

/** Modpack catalog of the content source; opening a pack swaps in its detail page and keeps the list (and scroll) alive underneath. */
export function ModpacksView() {
  const source = useSource();
  const plugins = usePlugins();
  const navigate = useUi((st) => st.navigate);
  return (
    <View>
      {plugins.isPending ? (
        <Loading>Loading content sources…</Loading>
      ) : plugins.isError ? (
        <Banner message={`Could not load content sources: ${errorMessage(plugins.error)}`} onRetry={() => plugins.refetch()} />
      ) : source?.categories.modpack ? (
        <Catalog key={source.id} source={source} />
      ) : (
        <>
          <SourcePicker className={s.sourcePicker} />
          <EmptyState icon="extension_off" action={<Button onClick={() => navigate("plugins")}>Open Plugins</Button>}>Enable a content source that offers modpacks.</EmptyState>
        </>
      )}
    </View>
  );
}

function Catalog({ source }: { source: SourceInfo }) {
  const packCategories = source.categories.modpack ?? [];
  // Stable so memoized rows skip re-rendering while the user types.
  const categoryLabel = useMemo(() => Object.fromEntries(packCategories.map((c) => [c.id, c.label])), [packCategories]);
  const pack = useUi((st) => st.route.pack);
  const navigate = useUi((st) => st.navigate);
  const back = useUi((st) => st.back);
  const [query, setQuery] = useRouteState("packs.query", "");
  const [gameVersion, setGameVersion] = useRouteState("packs.gameVersion", "");
  const [loader, setLoader] = useRouteState<PackLoader>("packs.loader", "");
  const [categories, setCategories] = useRouteState("packs.categories", NO_CATEGORIES);
  const [sort, setSort] = useRouteState("packs.sort", source.sorts[0]?.id ?? "");
  const [favOnly, setFavOnly] = useRouteState("packs.favOnly", false);
  // A pack opened under another source stays closed until that source is picked again.
  const open = pack?.source === source.id ? pack.hit : null;
  const setOpen = useCallback((hit: Hit) => navigate("modpacks", { pack: { source: source.id, hit } }), [navigate, source.id]);
  const favorites = useFavorites(source.id, "modpack");
  const debounced = useDebounced(query.trim(), 300);
  const filters = { query: debounced, gameVersion: gameVersion || undefined, loader: loader || undefined, categories, sort };
  const filtered = !!(debounced || gameVersion || loader || categories.length);

  const [offset, setOffset] = useRouteState(`packs.offset.${source.id}`, 0);
  const summary = useRef<HTMLDivElement>(null);
  const gameVersions = useQuery({ ...gameVersionsQuery, select: (versions) => versions.filter((v) => v.type === "release").map((v) => v.id) });
  const packs = useQuery({
    queryKey: ["packs", source.id, filters, offset],
    queryFn: () => sources.search(source.id, { kind: "modpack", ...filters, offset, limit: PACK_PAGE }),
    enabled: !favOnly && debounced === query.trim(),
    gcTime: 60_000,
  });
  const total = favOnly ? favorites.hits.length : packs.data?.total ?? 0;
  const pageOffset = favOnly ? Math.min(offset, Math.max(0, Math.ceil(total / PACK_PAGE) - 1) * PACK_PAGE) : offset;
  const hits = favOnly ? favorites.hits.slice(pageOffset, pageOffset + PACK_PAGE) : packs.data?.hits ?? [];
  const page = (next: number) => {
    setOffset(next);
    summary.current?.focus({ preventScroll: true });
    summary.current?.closest("main")?.scrollTo(0, 0);
  };

  const toggleCategory = (c: string) => {
    setFavOnly(false);
    setOffset(0);
    setCategories((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));
  };
  const reset = () => {
    setOffset(0);
    setQuery("");
    setGameVersion("");
    setLoader("");
    setCategories([]);
  };

  return (
    <>
      {open && (
        <Suspense fallback={<Loading>Loading modpack…</Loading>}>
          <PackDetail source={source} hit={open} preferredVersion={gameVersion} onBack={back} />
        </Suspense>
      )}
      {/* Hovering any pack warms the detail chunk, so opening one doesn't wait on it. */}
      <div className={s.packs} hidden={!!open} onPointerOver={loadDetail} onFocus={loadDetail}>
        <div className={s.packsFilters}>
          <SourcePicker />
          <div className={s.packsFilterRow}>
            <SearchInput className={s.packsSearch} label="Search modpacks" value={query} onChange={(value) => { setOffset(0); setQuery(value); }} />
            <Select
              label="Minecraft version"
              className={s.packsVersion}
              value={gameVersion}
              onChange={(value) => { setOffset(0); setGameVersion(value); }}
              placeholder="Loading versions…"
              options={[{ value: "", label: "Any version" }, ...(gameVersions.data ?? []).map((v) => ({ value: v, label: v }))]}
            />
            <PillGroup label="Loader">
              {LOADER_PILLS.map(([value, label]) => (
                <Pill key={label} pressed={loader === value} onClick={() => { setOffset(0); setLoader(value); }}>
                  {label}
                </Pill>
              ))}
            </PillGroup>
            <Select label="Sort" className={s.packsSort} value={sort} onChange={(value) => { setOffset(0); setSort(value); }} options={source.sorts.map((c) => ({ value: c.id, label: c.label }))} />
          </div>
          <div className={s.packsFilterRow}>
            <PillGroup label="Categories" wrap>
              <Pill pressed={favOnly} icon="star" count={favorites.hits.length} onClick={() => { setOffset(0); setFavOnly((f) => !f); }}>
                Favorites
              </Pill>
              {packCategories.map((c) => (
                <Pill key={c.id} pressed={categories.includes(c.id)} onClick={() => toggleCategory(c.id)}>
                  {c.label}
                </Pill>
              ))}
            </PillGroup>
          </div>
        </div>

        <div className={s.packsSummary} ref={summary} tabIndex={-1}>
          <span className="mono" role="status">{favOnly || packs.data ? `${total.toLocaleString("en")} modpacks` : packs.isError ? "Search failed" : "Searching…"}</span>
          {!favOnly && filtered && <Button variant="link" onClick={reset}>Clear filters</Button>}
        </div>
        <div className={s.packsList}>
          {!favOnly && packs.isError ? (
            <Banner message={`${source.name} search failed: ${errorMessage(packs.error)}`} onRetry={() => packs.refetch()} />
          ) : !favOnly && !packs.data ? (
            Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={124} />)
          ) : !hits.length ? (
            favOnly ? <EmptyState icon="star">No favorite modpacks yet. Open one and star it.</EmptyState> : (
              <EmptyState icon="search_off" action={filtered && <Button onClick={reset}>Clear filters</Button>}>
                No modpacks match these filters.
              </EmptyState>
            )
          ) : (
            hits.map((h) => <PackRow key={h.id} hit={h} categoryLabel={categoryLabel} onOpen={setOpen} favorite={favorites.ids.has(h.id)} onFavorite={favorites.toggle} />)
          )}
        </div>
        {(total > PACK_PAGE || pageOffset > 0) && (
          <nav className={s.packsPages} aria-label="Modpack pages">
            <IconButton icon="chevron_left" label="Previous page" disabled={pageOffset === 0} onClick={() => page(Math.max(0, pageOffset - PACK_PAGE))} />
            <span className="mono" aria-live="polite">Page {Math.floor(pageOffset / PACK_PAGE) + 1}{total > 0 && ` of ${Math.ceil(total / PACK_PAGE)}`}</span>
            <IconButton icon="chevron_right" label="Next page" disabled={!hits.length || pageOffset + hits.length >= total} onClick={() => page(pageOffset + hits.length)} />
          </nav>
        )}
      </div>
    </>
  );
}

const PackRow = memo(function PackRow({ hit: h, categoryLabel, onOpen, favorite, onFavorite }: { hit: Hit; categoryLabel: Record<string, string>; onOpen(h: Hit): void; favorite: boolean; onFavorite(h: Hit): void }) {
  const installing = useInstalling(h.id);
  const loaders = PACK_LOADERS.filter((l) => h.categories.includes(l));
  const cats = h.categories.filter((c) => c in categoryLabel);
  const mc = h.gameVersions.length > 1 ? `${h.gameVersions[0]} – ${h.gameVersions.at(-1)}` : h.gameVersions[0];
  return (
    <button className={cx(s.packRow, "sheen")} onClick={() => onOpen(h)} style={{ "--pack": packColor(h.color) } as React.CSSProperties}
      {...contextActions(`${h.title} actions`, [
        { icon: "open_in_new", label: "Open details", onSelect: () => onOpen(h) },
        { icon: "star", label: favorite ? "Remove from favorites" : "Add to favorites", onSelect: () => onFavorite(h) },
      ])}>
      <div className={s.packThumb}>
        {h.bannerUrl ? <img src={h.bannerUrl} alt="" loading="lazy" /> : h.iconUrl && <img className={s.blur} src={h.iconUrl} alt="" loading="lazy" />}
      </div>
      <div className={s.packBody}>
        <div className={s.packTitle}>
          <span className={s.packIcon}>{h.iconUrl ? <img src={h.iconUrl} alt="" loading="lazy" /> : <Icon name="inventory_2" />}</span>
          <strong>{h.title}</strong>
          <span className={s.by}>by {h.author}</span>
          {installing && <Chip variant="accent" icon="progress_activity" spin>Installing</Chip>}
        </div>
        <p className={s.packDesc}>{h.description}</p>
        <div className={s.packMeta}>
          <span className={cx(s.stat, "mono")}><Icon name="download" />{compact(h.downloads)}</span>
          <span className={cx(s.stat, "mono")}><Icon name="favorite" />{compact(h.follows)}</span>
          <span className={s.stat}><Icon name="update" />{ago(h.updated)}</span>
          {mc && <Chip variant="tag">{mc}</Chip>}
          {loaders.map((l) => <Chip key={l}>{LOADERS[l]}</Chip>)}
          {cats.map((c) => <Chip key={c} variant="ghost">{categoryLabel[c]}</Chip>)}
        </div>
      </div>
      <Icon name="chevron_right" className={s.packChevron} />
    </button>
  );
});
