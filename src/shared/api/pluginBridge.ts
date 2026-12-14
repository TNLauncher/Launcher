// The launcher side of the plugin bridge. Plugin frames are sandboxed iframes (opaque origin, no Tauri);
// they talk to this window over postMessage and this module relays to Rust, naming the plugin by the
// frame a message came from, never by what the message says. Protocol: src-tauri/src/plugins/sdk.js.
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { call } from "@/shared/api/ipc";

/** A `plugin-call` event from Rust: run `method(...args)` in the plugin's background frame. */
interface PluginCall {
  id: number;
  expiresAt: number;
  plugin: string;
  /** What the plugin registered: `source`, `account`, `importer` or `runtime`. */
  target: string;
  method: string;
  args: unknown[];
}

interface Frame {
  plugin: string;
  /** Runs `main` and answers calls; pages only send requests. */
  background: boolean;
  /** Gets game events (manifest `permissions.instances`). */
  instances: boolean;
}

interface Background {
  win: Window;
  ready: boolean;
}

const frames = new Map<Window, Frame>();
const backgrounds = new Map<string, Background>();
interface Pending {
  call: PluginCall;
  timer: ReturnType<typeof setTimeout>;
  window?: Window;
}
const pending = new Map<number, Pending>();
/** Frames whose plugin finished `activate`; kept on the window so a remount (StrictMode) stays ready. */
const readyFrames = new WeakSet<Window>();

const usePluginStore = create<{ failures: Record<string, string>; revision: number }>(() => ({ failures: {}, revision: 0 }));
function setFailure(plugin: string, error: string | null) {
  usePluginStore.setState((s) => {
    const { [plugin]: _, ...rest } = s.failures;
    return { failures: error ? { ...rest, [plugin]: error } : rest };
  });
}

/** Plugins whose `activate` threw, by id. */
export const usePluginFailures = () => usePluginStore((s) => s.failures);
/** Bumped on `reloadPlugins` so every mounted plugin frame remounts with fresh files from disk. */
export const usePluginRevision = () => usePluginStore((s) => s.revision);
export const bumpPluginRevision = () => usePluginStore.setState((s) => ({ failures: {}, revision: s.revision + 1 }));

/** The `plugin` scheme root for this platform (`plugin://localhost/`, `http://plugin.localhost/` on Windows). */
export const pluginBase = convertFileSrc("", "plugin");

const post = (win: Window, msg: object) => win.postMessage({ tn: 1, ...msg }, "*");
function forget(id: number) {
  const entry = pending.get(id);
  if (entry) clearTimeout(entry.timer);
  pending.delete(id);
}

function reply(id: number, ok: boolean, value: unknown) {
  forget(id);
  return call<void>("plugin_reply", { id, ok, value: value ?? null });
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function deliver(entry: Pending) {
  const c = entry.call;
  if (c.expiresAt <= Date.now()) {
    forget(c.id);
    return;
  }
  if (entry.window) return;
  const error = usePluginStore.getState().failures[c.plugin];
  if (error) {
    void reply(c.id, false, `${c.plugin} failed to start: ${error}`);
    return;
  }
  const bg = backgrounds.get(c.plugin);
  if (!bg?.ready) return;
  entry.window = bg.win;
  post(bg.win, { type: "call", callId: c.id, target: c.target, method: c.method, args: c.args });
  c.args = [];
}

/** Registers a mounted plugin frame; returns its cleanup. */
export function attachFrame(win: Window, plugin: string, background: boolean, instances: boolean): () => void {
  frames.set(win, { plugin, background, instances });
  if (background) {
    backgrounds.set(plugin, { win, ready: readyFrames.has(win) });
    for (const entry of pending.values()) if (entry.call.plugin === plugin) deliver(entry);
  }
  return () => {
    frames.delete(win);
    if (background && backgrounds.get(plugin)?.win === win) {
      backgrounds.delete(plugin);
      // A call already sent may have side effects. Fail it instead of replaying it on a replacement frame.
      for (const { call: c, window } of pending.values()) {
        if (window === win) void reply(c.id, false, `${plugin} closed before answering`);
      }
    }
  };
}

/** Sends an event to every frame of plugins allowed to see instances (`tn.events.on`). */
export function broadcast(name: "game-launching" | "game-started" | "game-log" | "game-exited", payload: object) {
  for (const [win, f] of frames) if (f.instances) post(win, { type: "event", name, payload });
}

/** Sends an event to every frame (`main` and open pages) of one plugin. */
export function emitToPlugin(plugin: string, name: string, payload: unknown) {
  for (const [win, f] of frames) if (f.plugin === plugin) post(win, { type: "event", name, payload });
}

window.addEventListener("message", (e) => {
  const frame = e.source && frames.get(e.source as Window);
  const m = e.data;
  if (!frame || !m || m.tn !== 1) return;
  const win = e.source as Window;
  const bg = frame.background ? backgrounds.get(frame.plugin) : undefined;
  const fromBackground = bg?.win === win;

  switch (m.type) {
    case "ready":
      if (!fromBackground) return;
      readyFrames.add(win);
      setFailure(frame.plugin, null);
      bg.ready = true;
      for (const entry of pending.values()) if (entry.call.plugin === frame.plugin) deliver(entry);
      break;
    case "failed":
      if (!fromBackground) return;
      setFailure(frame.plugin, String(m.error));
      for (const { call: c } of pending.values()) {
        if (c.plugin === frame.plugin) void reply(c.id, false, `${frame.plugin} failed to start: ${String(m.error)}`);
      }
      break;
    case "result": {
      const entry = pending.get(m.callId);
      if (!fromBackground || entry?.window !== win) return;
      if (entry.call.expiresAt <= Date.now()) {
        forget(m.callId);
        return;
      }
      void reply(m.callId, !!m.ok, m.ok ? m.value : String(m.error));
      break;
    }
    case "emit":
      emitToPlugin(frame.plugin, String(m.name), m.payload ?? null);
      break;
    case "request": {
      const method = String(m.method);
      const params = m.params ?? null;
      call<unknown>("plugin_request", { plugin: frame.plugin, method, params }).then(
        (value) => {
          post(win, { type: "response", id: m.id, ok: true, value });
          if (method === "storage.set" && params && typeof params === "object" && "key" in params) {
            emitToPlugin(frame.plugin, "storage-changed", {
              key: (params as { key: unknown }).key,
              value: (params as { value?: unknown }).value ?? null,
            });
          }
        },
        (err) => post(win, { type: "response", id: m.id, ok: false, error: errorText(err) })
      );
      break;
    }
  }
});

// Events Rust sends one plugin, such as `repair-progress` for a repair it asked for.
void listen<{ plugin: string; name: string; payload: unknown }>("plugin-event", (e) => emitToPlugin(e.payload.plugin, e.payload.name, e.payload.payload));

// Started at import, before anything can ask Rust for a plugin call; Rust holds calls until then.
void listen<PluginCall>("plugin-call", ({ payload: call }) => {
  if (call.expiresAt <= Date.now() || pending.has(call.id)) return;
  const entry = { call, timer: setTimeout(() => forget(call.id), call.expiresAt - Date.now()) };
  pending.set(call.id, entry);
  deliver(entry);
}).then(() => call<void>("plugin_host_ready"));
