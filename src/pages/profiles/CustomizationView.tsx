import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLauncher } from "@/entities/launcher";
import { usePlugins } from "@/entities/plugin";
import { SkinHead, useSheet, useSkin } from "@/entities/skin";
import { SkinModel, type Pose } from "@/features/skin-preview";
import { launcher } from "@/shared/api/launcher";
import { bumpPluginRevision } from "@/shared/api/pluginBridge";
import { sources, type PluginEntry } from "@/shared/api/sources";
import type { AccessorySlot, Account, Outfit } from "@/shared/api/models";
import { AccessoriesPanel, hiddenBy, ItemActions, ItemIcon, scrollStrip, TryButton } from "./AccessoriesPanel";
import { outfitForSlot, sameAccessories } from "./accessories";
import { errorMessage } from "@/shared/lib/format";
import { useUi } from "@/shared/routes";
import { Banner, Button, Dialog, DialogText, EmptyState, Icon, IconButton, Input, Loading, Pill, PillGroup, Select, toast, View } from "@/shared/ui";
import { covers, miniSlots, useAccessories } from "./useAccessories";
import { readTexture } from "./readTexture";
import p from "./profiles.module.css";
import s from "./customization.module.css";

const empty: Outfit = { name: "", skin: null, cape: null, elytra: null, slim: false, accessories: {} };
const parts = ["skin", "cape", "elytra"] as const;
type Part = typeof parts[number];
const labels = { skin: "Skin", cape: "Cape", elytra: "Elytra" };
const slots = Array.from({ length: 10 }, (_, i) => i + 1);
const url = (png: string) => "data:image/png;base64," + png;
const body = (o: Outfit) => o.skin ? { texture: url(o.skin), slim: o.slim } : null;
const same = (a: Outfit, b: Outfit) => a.slim === b.slim && parts.every(k => a[k] === b[k])
  && sameAccessories(a.accessories, b.accessories);
const scale = () => Math.min(15, Math.max(7, Math.floor((window.innerHeight - 270) / 36)));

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
  const query = useQuery({
    queryKey: ["wardrobe", account.id], queryFn: () => launcher.wardrobe(account.id),
    enabled, staleTime: 0, retry: false, networkMode: "always",
  });
  const rows = enabled ? query.data ?? [] : [];
  const [draft, setDraft] = useState<Partial<Outfit>>();
  const [selected, select] = useState(0);
  const [undo, setUndo] = useState<{ draft?: Partial<Outfit>; selected: number; message: string }>();
  const [showItems, setShowItems] = useState(false);
  const [trial, preview] = useState<string | number>();
  const [comparing, compare] = useState(false);
  const [view, setCamera] = useState<Part | "back" | "feet" | "head" | "torso">("skin");
  const stage = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [focus, setFocus] = useState<{ id: string; x: number; y: number; zoom: number }>();
  const [baseZoom, setBaseZoom] = useState(1);
  const [zooming, showZoom] = useState(false);
  const zoomTimer = useRef<number>(undefined);
  const wheel = useRef({ delta: 0, time: 0 });
  const [pose, setPose] = useState<Pose>("idle");
  const [paused, setPaused] = useState(false);
  const [reset, setReset] = useState(0);
  const setView = (next: typeof view) => {
    setFocus(undefined);
    showZoom(false);
    setCamera(next);
    setBaseZoom(next === "feet" || next === "head" ? 1.8 : next === "torso" ? 1.4 : 1);
    setReset(n => n + 1);
  };
  function adjust(steps: number) {
    const move = (value: number) => Math.max(6, Math.min(20, Math.round(value * 10) + steps)) / 10;
    if (focus) setFocus(prev => prev && { ...prev, zoom: move(prev.zoom) });
    else setBaseZoom(move);
    showZoom(true);
    window.clearTimeout(zoomTimer.current);
    zoomTimer.current = window.setTimeout(() => showZoom(false), 800);
  }

  function scroll(e: React.WheelEvent) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const input = wheel.current;
    if (e.timeStamp - input.time > 200 || input.delta * e.deltaY < 0) input.delta = 0;
    input.time = e.timeStamp;
    // A wheel notch is one step, while a touchpad sends many small pixel deltas.
    const step = 40;
    input.delta += e.deltaMode ? Math.sign(e.deltaY) * step : Math.max(-step, Math.min(step, e.deltaY));
    if (Math.abs(input.delta) >= step) {
      adjust(-Math.sign(input.delta));
      input.delta %= step;
    }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"save" | "delete" | null>(null);
  const [target, setTarget] = useState(1);
  const [name, setName] = useState("");
  const [px, setPx] = useState(scale);
  useEffect(() => {
    const resize = () => setPx(scale());
    const clear = () => { compare(false); preview(undefined); };
    window.addEventListener("blur", clear);
    window.addEventListener("resize", resize);
    return () => {
      window.clearTimeout(zoomTimer.current);
      window.removeEventListener("blur", clear);
      window.removeEventListener("resize", resize);
    };
  }, []);
  const get = (slot: number) => rows.find(row => row.slot === slot);
  const synced = enabled && query.isSuccess;
  const fallback = current && !(enabled && query.data)
    ? { ...empty, skin: current.texture.split(",")[1], slim: current.slim } : empty;
  const active = get(0);
  const worn = active ?? fallback;
  // Only override edited parts when a delayed sync brings in the rest of the outfit.
  const look = { ...worn, ...draft };
  const currentItems = look.accessories ?? {};
  // Only the renderer gets a temporary outfit. Writes and undo always use the draft.
  const outfit = comparing ? worn : typeof trial === "number" ? get(trial) : undefined;
  const shown = outfit ?? look;
  const elytra = view === "elytra" && !!shown.elytra;
  const catalog = useAccessories(account.id, supports, rows, currentItems, showItems, elytra,
    !comparing && typeof trial === "string" ? trial : undefined, outfit);
  const { models, covered, editable, compatibility } = catalog;
  const browsing = catalog.available && showItems;
  const saved = get(target);
  const locked = busy || query.isFetching || !synced || (supports && catalog.isFetching);
  const sourceUnavailable = !!get(selected)?.unavailable;
  const applyOutfit = outfitForSlot(look, active, "", editable);
  const saveOutfit = outfitForSlot(look, saved, name, editable);
  const changed = !same(look, worn);
  const writableSlots = slots.filter(n => !get(n)?.unavailable);
  const freeSlot = writableSlots.find(n => !get(n));
  const occupied = slots.filter(n => get(n));
  const saveTarget = selected || freeSlot || writableSlots[0];
  const back = view === "back" || view === "cape" || view === "elytra";
  const zoom = focus?.zoom ?? baseZoom;
  const offset = focus ? focus.y : view === "feet" ? -10 : view === "head" ? 10 : view === "torso" ? 2 : 0;
  const wings = (elytra && !catalog.previewBack) || (!covered && !shown.cape && view === "skin");
  const hint = catalog.trial?.replaced.length ? "Replaces " + catalog.trial.replaced.join(", ") :
    catalog.candidate ? "Click to equip" :
    elytra && covered ? "Elytra temporarily hide back accessories." :
    covered && shown.cape ? "Back accessories temporarily hide your cape." :
    "Drag to turn · Scroll to zoom · Double-click to reset";
  const status = comparing ? "Wearing" : outfit ? "Trying " + outfit.name :
    catalog.candidate ? "Trying " + catalog.candidate.name : !synced || changed ? "Preview" : "Wearing";

  function edit(next: Partial<Outfit> | undefined, message?: string) {
    preview(undefined);
    setUndo(message ? { draft, selected, message } : undefined);
    setDraft(next);
    setError("");
  }

  const temporary = comparing || trial !== undefined;
  const inspected = focus && models.get(focus.id) && catalog.panel.items.find(item =>
    item.id === focus.id && currentItems[item.slot]?.id === item.id);
  const controls = {
    disabled: !editable || locked || sourceUnavailable || comparing,
    remove(slot: AccessorySlot, name: string) {
      const accessories = { ...currentItems };
      delete accessories[slot];
      edit({ ...draft, accessories }, `Removed ${name}.`);
      if (inspected?.slot === slot) closeFocus();
    },
    tint(slot: AccessorySlot, color: string) {
      const entry = currentItems[slot];
      if (entry) edit({ ...draft, accessories: { ...currentItems, [slot]: { ...entry, color } } });
    },
  };

  function closeFocus() {
    setFocus(undefined);
    showZoom(false);
    returnTo.current?.focus({ preventScroll: true });
    returnTo.current = null;
  }

  function pick(id?: string, trigger?: HTMLButtonElement) {
    if (temporary) return true;
    if (!id || id === focus?.id) {
      if (focus) closeFocus();
      return true;
    }
    const scene = stage.current!.querySelector<HTMLElement>('[role="slider"]')!;
    const faces = scene.querySelectorAll(`[data-accessory="${CSS.escape(id)}"] [data-face]`);
    if (!faces.length) {
      setFocus(undefined);
      return false;
    }
    // Measure all parts together, including paired boots and animated wings.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const face of faces) {
      const rect = face.getBoundingClientRect();
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    const box = scene.getBoundingClientRect();
    const transform = new DOMMatrixReadOnly(getComputedStyle(scene.firstElementChild!).transform);
    const scale = transform.a * px;
    const x = (transform.e + (box.left + box.right - left - right) / 2) / scale;
    const y = (transform.f + (box.top + box.bottom - top - bottom) / 2) / scale;
    const fit = Math.min(stage.current!.clientWidth * 0.82 / (right - left), box.height * 0.8 / (bottom - top));
    returnTo.current = trigger ?? scene;
    showZoom(false);
    setFocus({ id, x, y, zoom: Math.max(6, Math.min(20, Math.floor(transform.a * fit * 10))) / 10 });
    return true;
  }

  useEffect(() => {
    if (!focus) return;
    if (!inspected) { setFocus(undefined); return; }
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]")) closeFocus();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focus?.id, inspected]);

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
      edit({ ...draft, [part]: png.split(",")[1], ...(part === "skin" && { slim: look.slim }) });
      setView(part);
    } catch {
      setError(`Choose a 64×${height} PNG up to 128 KiB for the ${labels[part].toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  }

  async function write(slot: number, remove = false) {
    const outfit = remove ? null : slot ? saveOutfit : applyOutfit;
    if (locked || sourceUnavailable || get(slot)?.unavailable || outfit === undefined) return;
    setBusy(true);
    setError("");
    try {
      await launcher.setOutfit(account.id, slot, outfit);
      const next = rows.filter(r => r.slot !== slot);
      if (outfit) next.push({ ...get(slot), ...outfit, slot });
      qc.setQueryData(["wardrobe", account.id], next);
      setFocus(undefined);
      setUndo(undefined);
      select(remove ? 0 : slot);
      if (!slot) {
        setDraft(undefined);
        await qc.invalidateQueries({ queryKey: ["skin", account.id] });
      }
      setDialog(null);
      toast(remove ? "Outfit deleted" : slot ? "Outfit saved" : catalog.appliedMessage);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return <View className={s.view}>
    <section ref={stage} className={p.stage + " " + s.stage} aria-label="Character preview" onWheel={scroll}
      onClick={e => { if (focus && e.target === e.currentTarget) closeFocus(); }}
      onDoubleClick={e => { if (e.target === e.currentTarget) setView("skin"); }}>
      {!inspected && <div className={s.identity}><strong>{account.name}</strong>
        <span role="status" title={status}>{sourceUnavailable || catalog.incomplete ? "Partial preview" : status}</span>
      </div>}
      <div className={s.turntable}>
        <SkinModel camera={reset} skin={body(shown)} px={px} back={back} label="Turn character"
          accessories={catalog.accessories} pose={pose} paused={paused} zoom={zoom} offset={offset}
          shift={focus?.x} focused={focus?.id} onPick={temporary ? undefined : pick} zooming={zooming}
          onZoom={adjust} onReset={() => setView("skin")}
          cape={!covered && !wings && shown.cape ? url(shown.cape) : null} elytra={wings && shown.elytra ? url(shown.elytra) : null} />
        {zoom === 1 && !focus && <div className={p.floor + " " + s.floor} />}
      </div>
      <div className={s.tools}>
        {zooming && <output className={s.zoom}>{Math.round(zoom * 100)}%</output>}
        <IconButton label="Zoom out" icon="remove" disabled={zoom <= 0.6} onClick={() => adjust(-1)} />
        <IconButton label="Zoom in" icon="add" disabled={zoom >= 2} onClick={() => adjust(1)} />
        <IconButton label="Reset camera" icon="restart_alt" onClick={() => setView("skin")} />
      </div>
      <div className={s.camera}>
        {inspected ? <>
          <div className={s.focusBar} role="group" aria-label="Focused accessory">
            <ItemIcon model={models.get(inspected.id)} color={currentItems[inspected.slot]?.color} />
            <div className={s.description} title={inspected.name}>{inspected.name}
              <small>{hiddenBy[inspected.slot] ? `Hidden by ${hiddenBy[inspected.slot]} in game` : inspected.slot}</small>
            </div>
            <Button size="sm" onClick={() => {
              setShowItems(true);
              catalog.panel.setFilter(inspected.slot);
              closeFocus();
            }}>Similar</Button>
            <ItemActions {...controls} disabled={controls.disabled || temporary} slot={inspected.slot} label={inspected.name}
              color={inspected.colorable ? currentItems[inspected.slot]?.color ?? "#ffffff" : undefined} />
            <IconButton autoFocus icon="close" label="Exit focus" onClick={closeFocus} />
          </div>
          <span role="status">{temporary ? hint : "Esc to exit focus"}</span>
        </> : <>
          <div className={s.controls}>
            <PillGroup label="Preview">
              {(["skin", "back", "cape", "elytra"] as const).map(k => (k === "skin" || k === "back" || look[k]) &&
                <Pill key={k} pressed={view === k} onClick={() => setView(k)}>
                  {k === "skin" ? offset ? "Full body" : "Front" : k === "back" ? "Back" : labels[k]}
                </Pill>)}
            </PillGroup>
            <PillGroup label="Pose">
              {(["idle", "walk", "fly"] as const).map(k => <Pill key={k} pressed={pose === k} onClick={() => {
                setPose(k); if (k === "fly" && offset) setView("skin");
              }}>{k === "idle" ? "Idle" : k === "walk" ? "Walk" : "Fly"}</Pill>)}
              <IconButton label={paused ? "Resume motion" : "Pause motion"} icon={paused ? "play_arrow" : "pause"} onClick={() => setPaused(!paused)} />
            </PillGroup>
            <Pill pressed={comparing} icon="compare" title="Hold to see what you’re wearing"
              disabled={!changed || !synced || active?.unavailable || busy}
              onPointerDown={e => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                compare(true);
              }}
              onPointerUp={() => compare(false)} onPointerCancel={() => compare(false)} onLostPointerCapture={() => compare(false)}
              onKeyDown={e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); compare(true); } }}
              onKeyUp={e => { if (e.key === " " || e.key === "Enter") compare(false); }} onBlur={() => compare(false)}>Compare</Pill>
          </div>
          <span role="status" title={hint}>{hint}</span>
        </>}
      </div>
    </section>
    <section className={p.side} aria-label="Customization">
      <div className={p.sideHead}>
        <h1>Customization</h1>
        <Button variant="link" disabled={busy || (!draft && !selected)} onClick={() => {
          edit(undefined); select(0); setView("skin");
        }}>Revert</Button>
      </div>
      {catalog.available && <PillGroup label="Customize" className={p.mode}>
        <Pill pressed={!showItems} onClick={() => setShowItems(false)}>Appearance</Pill>
        <Pill pressed={showItems} onClick={() => setShowItems(true)}>Accessories</Pill>
      </PillGroup>}
      {catalog.issue && <div className={s.notice} role="status">
        {catalog.issue}
        <Button size="sm" disabled={busy || catalog.isFetching} onClick={() => catalog.retry()}>Retry</Button>
      </div>}
      <div className={browsing ? s.picker : s.editor}>
        {browsing && !catalog.loaded ? <span className={s.hint}>
          {catalog.isFetching ? "Loading accessories…" : "Retry to preview your accessories."}
        </span> : browsing ? <AccessoriesPanel preview={preview} {...catalog.panel} models={models} current={currentItems}
          {...controls} focused={focus?.id} pick={pick}
          change={(accessories, message, slot) => {
            if (!sameAccessories(accessories, currentItems)) edit({ ...draft, accessories }, message);
            if (!slot) return;
            const next = covers(slot) || slot === "tail" ? "back" : pose === "fly" ? "skin" :
              slot === "head" || slot === "face" ? "head" : slot === "feet" ? "feet" :
              slot === "chest" || slot === "hands" ? "torso" : "skin";
            setFocus(undefined);
            if (next !== view) setView(next);
          }} /> : <>
          <div className={s.group}>
            <h2>Player model</h2>
            <div className={s.models} role="group" aria-label="Player model">
              {[false, true].map(slim => <button key={String(slim)} type="button" aria-pressed={look.slim === slim}
                disabled={busy || sourceUnavailable || !look.skin} onClick={() => { edit({ ...draft, skin: look.skin, slim }); setView("skin"); }}>
                <span className={s.figure} data-slim={slim} aria-hidden />
                <span>{slim ? "Alex" : "Steve"}<small>{slim ? "Slim" : "Classic"}</small></span>
                {look.slim === slim && <Icon name="check_circle" fill size={16} />}
              </button>)}
            </div>
            {!look.skin && <span className={s.hint}>Upload a skin to choose its arm width.</span>}
          </div>
          <div className={s.group}>
            <h2>Textures</h2>
            {parts.map(part => <TextureRow key={part} part={part} look={look} disabled={busy || sourceUnavailable}
              upload={file => upload(part, file)}
              clear={() => {
                edit({ ...draft, [part]: null, ...(part === "skin" && { slim: false }) });
                setView("skin");
              }} />)}
            <span className={s.hint}>PNG files up to 128 KiB each</span>
          </div>
        </>}
      </div>
      {!dialog && error && <Banner message={error} onDismiss={() => setError("")} />}
      <div className={s.footer}>
        {undo && <div className={s.notice} role="status">
          <span title={undo.message}>{undo.message}</span>
          <Button size="sm" disabled={busy} onClick={() => {
            select(undo.selected); edit(undo.draft); setView("skin");
          }}>Undo</Button>
        </div>}
        <div id="outfit-status" className={s.hint} role="status">
          {compatibility && <div className={s.compatibility} data-warning={catalog.unsupported} title={compatibility}>{compatibility}</div>}
          {synced && !sourceUnavailable && !active?.unavailable && !applyOutfit && !catalog.isFetching &&
            "Reconnect to apply accessory changes."}
        </div>
        <div className={s.actions}>
          <Button disabled={locked || sourceUnavailable || !saveTarget} onClick={() => open(saveTarget, "save")}>Save outfit</Button>
          <Button variant="primary" aria-describedby="outfit-status" disabled={locked || sourceUnavailable || !applyOutfit || !changed} onClick={() => write(0)}>Apply</Button>
        </div>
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
            <span>{occupied.length} / 10</span>
            {rows.some(row => row.unavailable) && <span role="status">
              {active?.unavailable ? "Worn outfit unavailable. Sync to retry." : "Missing textures. Sync to retry."}
            </span>}
            <IconButton label="Sync wardrobe" icon="refresh" disabled={busy} onClick={() => {
              void query.refetch(); if (supports) catalog.retry(true);
            }} />
          </>}
      </div>
      <div className={s.slots} onWheel={scrollStrip}>
        {(freeSlot ? [...occupied, freeSlot] : occupied).map(slot => {
          const row = get(slot);
          const title = !synced || row?.unavailable ? `Slot ${slot} unavailable` : row ? `Preview ${row.name}` : `Save to slot ${slot}`;
          return <TryButton key={slot} preview={preview} candidate={row && slot !== selected ? slot : undefined} className={s.slot} title={title} aria-label={title}
            aria-pressed={row ? selected === slot : undefined} disabled={locked || (row ? row.unavailable : sourceUnavailable)}
            onClick={() => {
              if (!row) return open(slot, "save");
              if (selected === slot) return;
              const dirty = draft && !same(look, get(selected) ?? worn);
              edit({ ...row, accessories: row.accessories ?? {} }, dirty ? "Switched outfits. Restore your draft?" : undefined);
              select(slot);
              setView("skin");
            }}>
            {row?.unavailable ? <><Icon name="hide_image" /><span>Slot {slot}</span></> : row ? <>
              <Thumbnail look={row} />
              {catalog.loaded && <div className={s.mini} aria-hidden>{miniSlots(row).map(k => {
                const entry = row.accessories![k]!;
                return <ItemIcon key={k} model={models.has(entry.id) ? models.get(entry.id) : null} color={entry.color} />;
              })}</div>}
              <span>{row.name}</span>
            </> : <Icon name="add" />}
          </TryButton>;
        })}
      </div>
      {selected > 0 && get(selected) && <IconButton icon="delete" label="Delete outfit" disabled={locked || sourceUnavailable}
        onClick={() => open(selected, "delete")} />}
    </section>
    {dialog && <Dialog open title={dialog === "save" ? "Save outfit" : "Delete outfit?"}
      onClose={() => { if (!busy) { setDialog(null); setError(""); } }}
      onSubmit={() => { if (dialog === "delete" || name.trim()) void write(target, dialog === "delete"); }}
      actions={<>
        <Button disabled={busy} onClick={() => { setDialog(null); setError(""); }}>Cancel</Button>
        <Button type="submit" variant={dialog === "delete" ? "destructive" : "primary"} loading={busy}
          disabled={locked || sourceUnavailable || saved?.unavailable || (dialog === "save" && (!saveOutfit || !name.trim()))}>
          {dialog === "delete" ? "Delete" : saved ? "Replace" : "Save"}
        </Button>
      </>}>
      {dialog === "delete" ? <DialogText>Remove “{saved?.name}” from your wardrobe on all devices? Your worn outfit stays the same.</DialogText> :
        <div className={s.group}>
          <label className={p.field}>Outfit name<Input autoFocus maxLength={32} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
          <Select label="Wardrobe slot" value={String(target)} disabled={busy}
            options={writableSlots.map(n => ({ value: String(n), label: `Slot ${n} · ${get(n)?.name ?? "Empty"}` }))}
            onChange={value => setTarget(Number(value))} />
          {!saveOutfit ? <DialogText>{saved?.unavailable ? "This slot is unavailable. Sync your wardrobe." :
            "Reconnect to save this outfit with its accessories, or choose a slot with the same items."}</DialogText> :
            saved && <DialogText>This replaces “{saved.name}” on all devices.</DialogText>}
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
