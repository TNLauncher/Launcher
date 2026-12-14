import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLauncher } from "@/entities/launcher";
import { usePlugins } from "@/entities/plugin";
import { SkinHead, useSheet, useSkin } from "@/entities/skin";
import { decodeAccessory, SkinModel, type Pose } from "@/features/skin-preview";
import { launcher } from "@/shared/api/launcher";
import { bumpPluginRevision } from "@/shared/api/pluginBridge";
import { sources, type PluginEntry } from "@/shared/api/sources";
import type { AccessorySlot, Account, Outfit } from "@/shared/api/models";
import { AccessoriesPanel, ItemIcon, type Models } from "./AccessoriesPanel";
import { accessorySlots, sameAccessories } from "./accessories";
import { errorMessage } from "@/shared/lib/format";
import { useUi } from "@/shared/routes";
import { Banner, Button, Dialog, DialogText, EmptyState, Icon, IconButton, Input, Loading, Pill, PillGroup, Select, toast, View } from "@/shared/ui";
import { readTexture } from "./readTexture";
import p from "./profiles.module.css";
import s from "./customization.module.css";

const empty: Outfit = { name: "", skin: null, cape: null, elytra: null, slim: false, accessories: {} };
const parts = ["skin", "cape", "elytra"] as const;
type Part = typeof parts[number];
const labels = { skin: "Skin", cape: "Cape", elytra: "Elytra" };
const slots = Array.from({ length: 10 }, (_, i) => i + 1);
const covers = (slot: AccessorySlot) => slot === "wings" || slot === "back";
const miniSlots = (row: Outfit) => accessorySlots.filter(k => row.accessories?.[k]).slice(0, 3);
const url = (png: string) => "data:image/png;base64," + png;
const body = (o: Outfit) => o.skin ? { texture: url(o.skin), slim: o.slim } : null;
const same = (a: Outfit, b: Outfit) => a.slim === b.slim && parts.every(k => a[k] === b[k])
  && sameAccessories(a.accessories, b.accessories);
const scale = () => Math.min(15, Math.max(7, Math.floor((window.innerHeight - 322) / 36)));

export function CustomizationView() {
  const account = useLauncher(st => st.snapshot?.account);
  const plugins = usePlugins();
  const provider = plugins.data?.find(plugin => plugin.id === account?.provider);
  if (plugins.isPending) return <Loading>Loading plugins…</Loading>;
  if (plugins.isError) return <Banner message={errorMessage(plugins.error)} onRetry={() => plugins.refetch()} />;
  if (!account || (account.provider !== "tnaccount" && !provider?.account?.wardrobe)) {
    return <View className={s.empty}><EmptyState icon="checkroom" action={
      <Button onClick={() => useUi.getState().navigate("profiles")}>Open profiles</Button>
    }>Select a TNLauncher profile to customize your character and save up to 10 outfits.</EmptyState></View>;
  }
  return <Editor key={account.id} account={account} provider={provider} />;
}

function Editor({ account, provider }: { account: Account; provider?: PluginEntry }) {
  const qc = useQueryClient();
  const current = useSkin(account);
  const disabled = provider && !provider.error && !provider.enabled;
  const enabled = !!(provider?.enabled && provider.account?.wardrobe);
  const supports = enabled && !!provider?.account?.accessories;
  const catalog = useQuery({
    queryKey: ["accessoryCatalog", account.id], queryFn: () => launcher.accessoryCatalog(account.id),
    enabled: supports, staleTime: 0, retry: false, networkMode: "always",
  });
  const index = supports && catalog.isSuccess ? catalog.data : undefined;
  const editable = index && !index.offline && !catalog.isFetching;
  const query = useQuery({
    queryKey: ["wardrobe", account.id], queryFn: () => launcher.wardrobe(account.id),
    enabled, staleTime: 0, retry: false,
  });
  const rows = enabled ? query.data ?? [] : [];
  const [draft, setDraft] = useState<Partial<Outfit>>();
  const [selected, select] = useState(0);
  const [showItems, setShowItems] = useState(false);
  const [filter, setFilter] = useState<"all" | AccessorySlot>("all");
  const [limit, setLimit] = useState(6);
  const [view, setCamera] = useState<Part | "back" | "feet">("skin");
  const [zoom, setZoom] = useState(1);
  const [pose, setPose] = useState<Pose>("idle");
  const [paused, setPaused] = useState(false);
  const [reset, setReset] = useState(0);
  const setView = (next: typeof view) => {
    setCamera(next);
    setZoom(next === "feet" ? 1.8 : 1);
    setReset(n => n + 1);
  };
  const adjust = (delta: number) => setZoom(value => Math.min(2, Math.max(0.6, value + delta * 0.2)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"save" | "delete" | null>(null);
  const [target, setTarget] = useState(1);
  const [name, setName] = useState("");
  const [px, setPx] = useState(scale);
  useEffect(() => {
    const resize = () => setPx(scale());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const get = (slot: number) => rows.find(row => row.slot === slot);
  const synced = enabled && query.isSuccess;
  const fallback = current && !(enabled && query.data)
    ? { ...empty, skin: current.texture.split(",")[1], slim: current.slim } : empty;
  const worn = get(0) ?? fallback;
  // Only override edited parts when a delayed sync brings in the rest of the outfit.
  const look = { ...worn, ...draft };
  const currentItems = look.accessories ?? {};
  const items = index?.items ?? [];
  const filtered = items.filter(item => filter === "all" || item.slot === filter);
  const visible = filtered.slice(0, limit);
  const needed = new Set(rows.flatMap(row => miniSlots(row).map(slot => row.accessories![slot]!.id)));
  const requested = items.filter(item => (showItems && visible.includes(item))
    || currentItems[item.slot]?.id === item.id || needed.has(item.id));
  const results = useQueries({ queries: requested.map(item => ({
    queryKey: ["accessoryModel", account.id, item.id, item.sha256],
    queryFn: async () => decodeAccessory(await launcher.accessoryModel(account.id, item.id)),
    staleTime: Infinity, retry: false, networkMode: "always" as const,
  })) });
  const models: Models = new Map(requested.map((item, i) => [item.id, results[i].isError ? null : results[i].data]));
  const elytra = view === "elytra" && look.elytra;
  const equipped = items.filter(item => currentItems[item.slot]?.id === item.id && models.get(item.id));
  const covered = equipped.some(item => covers(item.slot));
  const accessories = equipped.filter(item => !elytra || !covers(item.slot)).map(item =>
    ({ ...models.get(item.id)!, color: currentItems[item.slot]?.color }));
  const saved = get(target);
  const locked = busy || query.isFetching || !synced || (supports && catalog.isFetching);
  const itemsChanged = !sameAccessories(currentItems, worn.accessories);
  const writeLocked = locked || (!editable && itemsChanged);
  const changed = !same(look, worn);
  const firstFree = slots.find(n => !get(n));
  const preview = body(look);
  const wings = view === "elytra" || (!covered && !look.cape && view === "skin");
  const hint = elytra && covered ? "Elytra temporarily hide back accessories." :
    covered && look.cape ? "Back accessories temporarily hide your cape." :
    (view === "cape" || view === "elytra") && !look[view]
      ? `Upload ${view === "cape" ? "a cape" : "an elytra"} texture to preview it here.`
      : "Drag or use arrows to turn · Double-click to reset";

  async function connect() {
    setBusy(true);
    setError("");
    try {
      if (disabled) await sources.setPluginEnabled(provider.id, true);
      const list = await sources.reloadPlugins();
      qc.setQueryData(["plugins"], list);
      bumpPluginRevision();
      void qc.invalidateQueries({ queryKey: ["skin", account.id] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function open(slot: number, mode: "save" | "delete") {
    setError("");
    setTarget(slot);
    setName(get(slot)?.name ?? "Outfit " + slot);
    setDialog(mode);
  }

  async function upload(part: Part, file: File) {
    const height = part === "skin" ? 64 : 32;
    setError("");
    setBusy(true);
    try {
      const png = await readTexture(file, height);
      setDraft({ ...draft, [part]: png.split(",")[1], ...(part === "skin" && { slim: look.slim }) });
      setView(part);
    } catch {
      setError(`Choose a 64×${height} PNG up to 128 KiB for the ${labels[part].toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  }

  async function write(slot: number, remove = false) {
    if (remove ? locked : writeLocked) return;
    const { skin, cape, elytra, slim } = look;
    const outfit = remove ? null : { skin, cape, elytra, slim, name: slot ? name.trim() : "",
      ...(editable && (slot || itemsChanged) && { accessories: currentItems }) };
    setBusy(true);
    setError("");
    try {
      await launcher.setOutfit(account.id, slot, outfit);
      const next = rows.filter(r => r.slot !== slot);
      if (outfit) next.push({ ...get(slot), ...outfit, slot });
      qc.setQueryData(["wardrobe", account.id], next);
      if (!slot) {
        setDraft(undefined);
        await qc.invalidateQueries({ queryKey: ["skin", account.id] });
      } else {
        select(remove ? 0 : slot);
      }
      setDialog(null);
      toast(remove ? "Outfit deleted" : slot ? "Outfit saved" : "Outfit applied. Rejoin to refresh in-game.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return <View className={s.view}>
    <section className={p.stage} aria-label="Character preview">
      <div className={s.identity}><strong>{account.name}</strong><span>{!synced || changed ? "Preview" : "Wearing"}</span></div>
      <div className={s.turntable}>
        <SkinModel camera={reset} skin={preview} px={px} back={view !== "skin" && view !== "feet"} label="Turn character"
          accessories={accessories} pose={pose} paused={paused} zoom={zoom} feet={view === "feet" && pose !== "fly"}
          onZoom={adjust} onReset={() => setView("skin")}
          cape={!covered && !wings && look.cape ? url(look.cape) : null} elytra={wings && look.elytra ? url(look.elytra) : null} />
        <div className={p.floor} />
      </div>
      <div className={s.tools}>
        <IconButton label="Zoom out" icon="remove" disabled={zoom <= 0.6} onClick={() => adjust(-1)} />
        <IconButton label="Zoom in" icon="add" disabled={zoom >= 2} onClick={() => adjust(1)} />
        <IconButton label="Reset camera" icon="restart_alt" onClick={() => setView("skin")} />
        <IconButton label={paused ? "Resume motion" : "Pause motion"} icon={paused ? "play_arrow" : "pause"} onClick={() => setPaused(!paused)} />
      </div>
      <div className={s.camera}>
        <div className={s.controls}>
          <PillGroup label="Preview" wrap>
            {(["skin", "back", "cape", "elytra"] as const).map(k => <Pill key={k} pressed={view === k || (k === "skin" && view === "feet")} onClick={() => setView(k)}>
              {k === "skin" ? "Front" : k === "back" ? "Back" : labels[k]}
            </Pill>)}
          </PillGroup>
          <PillGroup label="Pose" wrap>
            {(["idle", "walk", "fly"] as const).map(k => <Pill key={k} pressed={pose === k} onClick={() => {
              setPose(k); if (k === "fly" && view === "feet") setView("skin");
            }}>{k === "idle" ? "Idle" : k === "walk" ? "Walk" : "Fly"}</Pill>)}
          </PillGroup>
        </div>
        <span role="status">{hint}</span>
      </div>
    </section>
    <section className={p.side} aria-label="Customization">
      <div className={p.sideHead}>
        <h1>Customization</h1>
        <Button variant="link" disabled={busy || (!draft && !selected)} onClick={() => {
          setDraft(undefined); select(0); setView("skin"); setError("");
        }}>Revert</Button>
      </div>
      {index && <PillGroup label="Customize" className={p.mode}>
        <Pill pressed={!showItems} onClick={() => setShowItems(false)}>Appearance</Pill>
        <Pill pressed={showItems} onClick={() => setShowItems(true)}>Accessories</Pill>
      </PillGroup>}
      {!index && itemsChanged && <span className={s.hint} role="status">
        Sync your wardrobe or revert accessory changes to save.
      </span>}
      <div className={s.editor} key={String(showItems)}>
        {index && showItems ? <AccessoriesPanel items={items} models={models} current={currentItems}
          filter={filter} setFilter={slot => { setFilter(slot); setLimit(6); }} visible={visible}
          more={filtered.length > limit ? () => setLimit(limit + 6) : undefined}
          disabled={!editable || locked} offline={index.offline} retry={() => {
            void catalog.refetch();
            results.forEach(result => { if (result.isError) void result.refetch(); });
          }}
          change={(accessories, focus) => {
            setDraft({ ...draft, accessories }); setError("");
            if (focus) setView(covers(focus) ? "back" : focus === "feet" && pose !== "fly" ? "feet" : "skin");
          }} /> : <>
          <div className={s.group}>
            <h2>Player model</h2>
            <div className={s.models} role="group" aria-label="Player model">
              {[false, true].map(slim => <button key={String(slim)} type="button" aria-pressed={look.slim === slim}
                disabled={busy || !look.skin} onClick={() => { setDraft({ ...draft, skin: look.skin, slim }); setView("skin"); }}>
                <span className={s.figure} data-slim={slim} aria-hidden />
                <span>{slim ? "Alex" : "Steve"}<small>{slim ? "Slim" : "Classic"}</small></span>
                {look.slim === slim && <Icon name="check_circle" fill size={16} />}
              </button>)}
            </div>
            {!look.skin && <span className={s.hint}>Upload a skin to choose its arm width.</span>}
          </div>
          <div className={s.group}>
            <h2>Textures</h2>
            {parts.map(part => <TextureRow key={part} part={part} look={look} disabled={busy}
              upload={file => upload(part, file)}
              clear={() => {
                setDraft({ ...draft, [part]: null, ...(part === "skin" && { slim: false }) });
                setView(part); setError("");
              }} />)}
            <span className={s.hint}>PNG files up to 128 KiB each</span>
          </div>
        </>}
      </div>
      {!dialog && error && <Banner message={error} onDismiss={() => setError("")} />}
      <div className={s.actions}>
        <Button disabled={writeLocked} onClick={() => open(selected || firstFree || 1, "save")}>Save outfit</Button>
        <Button variant="primary" disabled={writeLocked || !changed} onClick={() => write(0)}>Apply</Button>
      </div>
    </section>
    <section className={s.wardrobe} aria-label="Wardrobe">
      <div className={s.heading}>
        <h2>Wardrobe</h2>
        {!enabled ? <>
          <span role="status">{disabled ? "Enable the TNLauncher plugin to save and apply outfits." :
            "Install or reload the TNLauncher account plugin (1.1.0+)."}</span>
          <Button size="sm" disabled={busy} onClick={connect}>{disabled ? "Enable plugin" : "Reload plugins"}</Button>
          {!disabled && <Button variant="link" onClick={() => useUi.getState().navigate("plugins")}>Manage plugins</Button>}
        </> : query.isFetching ? <span role="status">Syncing outfits…</span> :
          !synced ? <>
            <span role="status" title={query.isError ? errorMessage(query.error) : undefined}>Sync unavailable. You can still preview textures.</span>
            <Button size="sm" icon="refresh" disabled={busy} onClick={() => query.refetch()}>Retry</Button>
          </> : <>
            <span>{rows.filter(r => r.slot).length} / 10</span>
            <IconButton label="Sync wardrobe" icon="refresh" disabled={busy} onClick={() => {
              void query.refetch(); if (supports) void catalog.refetch();
            }} />
          </>}
        {selected > 0 && get(selected) && <Button variant="link" disabled={locked} onClick={() => open(selected, "delete")}>Delete outfit</Button>}
      </div>
      <div className={s.slots}>
        {slots.map(slot => {
          const row = get(slot);
          const title = !synced ? `Slot ${slot} unavailable` : row ? `Preview ${row.name}` : `Save to slot ${slot}`;
          return <button key={slot} type="button" className={s.slot} title={title} aria-label={title}
            aria-pressed={row ? selected === slot : undefined} disabled={row ? locked : writeLocked}
            onClick={() => {
              if (!row) return open(slot, "save");
              setError("");
              setDraft({ ...row, accessories: index ? row.accessories ?? {} : worn.accessories });
              select(slot);
              setView("skin");
            }}>
            {row ? <>
              <Thumbnail look={row} />
              {index && <div className={s.mini} aria-hidden>{miniSlots(row).map(k => {
                const entry = row.accessories![k]!;
                return <ItemIcon key={k} model={models.has(entry.id) ? models.get(entry.id) : null} color={entry.color} />;
              })}</div>}
              <span>{row.name}</span>
            </> : <><Icon name="add" /><span>Slot {slot}</span></>}
          </button>;
        })}
      </div>
    </section>
    {dialog && <Dialog open title={dialog === "save" ? "Save outfit" : "Delete outfit?"}
      onClose={() => { if (!busy) { setDialog(null); setError(""); } }}
      onSubmit={() => { if (dialog === "delete" || name.trim()) void write(target, dialog === "delete"); }}
      actions={<>
        <Button disabled={busy} onClick={() => { setDialog(null); setError(""); }}>Cancel</Button>
        <Button type="submit" variant={dialog === "delete" ? "destructive" : "primary"} loading={busy}
          disabled={locked || (dialog === "save" && (writeLocked || !name.trim()))}>
          {dialog === "delete" ? "Delete" : saved ? "Replace" : "Save"}
        </Button>
      </>}>
      {dialog === "delete" ? <DialogText>Remove “{saved?.name}” from your wardrobe on all devices? Your worn outfit stays the same.</DialogText> :
        <div className={s.group}>
          <label className={p.field}>Outfit name<Input autoFocus maxLength={32} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
          <Select label="Wardrobe slot" value={String(target)} disabled={busy}
            options={slots.map(n => ({ value: String(n), label: `Slot ${n} · ${get(n)?.name ?? "Empty"}` }))}
            onChange={value => setTarget(Number(value))} />
          {saved && <DialogText>This replaces “{saved.name}” on all devices.</DialogText>}
        </div>}
      {error && <Banner message={error} />}
    </Dialog>}
  </View>;
}

function TextureRow({ part, look, disabled, upload, clear }: {
  part: Part; look: Outfit; disabled: boolean; upload(file: File): void; clear(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = labels[part];
  const action = look[part] ? "Replace" : "Upload";
  return <div className={s.row}>
    <Swatch part={part} look={look} />
    <div>{label}<small>{part === "skin" ? "64 × 64" : "64 × 32"} px</small></div>
    <input ref={input} hidden type="file" accept="image/png" aria-label={label + " PNG"} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) upload(file);
    }} />
    <Button size="sm" disabled={disabled} aria-label={action + " " + label} onClick={() => input.current?.click()}>{action}</Button>
    {look[part] && <IconButton icon="close" label={"Remove " + label} disabled={disabled} onClick={clear} />}
  </div>;
}

function Thumbnail({ look }: { look: Outfit }) {
  const sheet = useSheet(body(look));
  if (!look.skin) return <Swatch look={look} part={look.cape ? "cape" : look.elytra ? "elytra" : "skin"} />;
  const arm = look.slim ? 3 : 4;
  const layer = (x: number, y: number, width: number, height: number, u: number, v: number, topU: number, topV: number) =>
    <span style={{
      left: x * 2, top: y * 2, width: width * 2, height: height * 2,
      backgroundPosition: `${-topU * 2}px ${-topV * 2}px, ${-u * 2}px ${-v * 2}px`,
      backgroundImage: sheet ? `url("${sheet}"), url("${sheet}")` : undefined,
    }} />;
  return <div className={s.thumbnail} aria-hidden>
    {layer(4, 0, 8, 8, 8, 8, 40, 8)}
    {layer(4, 8, 8, 12, 20, 20, 20, 36)}
    {layer(4 - arm, 8, arm, 12, 44, 20, 44, 36)}
    {layer(12, 8, arm, 12, 36, 52, 52, 52)}
  </div>;
}

function Swatch({ part, look }: { part: Part; look: Outfit }) {
  const png = look[part];
  return <div className={s.swatch} aria-hidden>
    {!png ? <Icon name={part === "skin" ? "person" : part === "cape" ? "checkroom" : "flight"} /> :
      part === "skin" ? <SkinHead name={look.name} skin={body(look)} size={32} /> :
      <span data-part={part} style={{ backgroundImage: `url("${url(png)}")` }} />}
  </div>;
}
