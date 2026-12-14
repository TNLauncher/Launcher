import { startTransition, useCallback, useEffect, useLayoutEffect, type SetStateAction } from "react";
import { create, createStore, useStore, type StoreApi } from "zustand";
import type { Hit } from "@/shared/api/sources";
import type { ContentKind } from "@/shared/api/models";

/** `plugin:<plugin id>:<page id>` = a page a plugin contributes. */
export type View = "home" | "profiles" | "customization" | "instances" | "modpacks" | "plugins" | "settings" | `plugin:${string}:${string}`;

/** Summary of a content item (mod, resource pack, shader) opened on its detail page. */
export interface ContentTarget {
  source: string;
  kind: ContentKind;
  instanceId: string;
  project: {
    id: string;
    title: string;
    description: string;
    iconUrl: string | null;
    author?: string;
    downloads?: number;
    follows?: number;
    updated?: string;
    bannerUrl?: string | null;
    color?: number | null;
  };
}

/** A screen: a section, optionally with one of its detail pages open. */
export interface Route {
  view: View;
  play?: { id: string; world?: string };
  instance?: string;
  pack?: { source: string; hit: Hit };
  content?: ContentTarget;
}

export interface UiState {
  key: string;
  idx: number;
  route: Route;
  /** Pushes a history entry; repeating the current route is a no-op. */
  navigate(view: View, detail?: Omit<Route, "view">): void;
  back(): void;
  forward(): void;
  canBack: boolean;
  canForward: boolean;
  /** The screen Back returns to. */
  previous: Route | undefined;
  /** Opens the "New instance" dialog from anywhere. */
  openNewInstance(): void;
  newInstanceOpen: boolean;
  closeNewInstance(): void;
}

interface Entry {
  route: Route;
  scroll: number;
  /** Per-screen state (filters, tabs) kept by `useRouteState`. */
  ui: StoreApi<Record<string, unknown>>;
}

// history.state carries only the key: WebKit throttles replaceState, so filter keystrokes must never touch history.
const entries = new Map<string, Entry>();
let seq = 0;
const newEntry = (route: Route, ui: Record<string, unknown> = {}) => {
  const key = `r${seq++}`;
  entries.set(key, { route, scroll: 0, ui: createStore(() => ({ ...ui })) });
  return key;
};

const sameRoute = (a: Route, b: Route) =>
  a.view === b.view &&
  a.play?.id === b.play?.id &&
  a.play?.world === b.play?.world &&
  a.instance === b.instance &&
  a.pack?.source === b.pack?.source &&
  a.pack?.hit.id === b.pack?.hit.id &&
  a.content?.source === b.content?.source &&
  a.content?.kind === b.content?.kind &&
  a.content?.instanceId === b.content?.instanceId &&
  a.content?.project.id === b.content?.project.id;

let scroller: HTMLElement | null = null;
/** The element whose scroll position each history entry remembers. */
export const registerScroller = (el: HTMLElement | null) => void (scroller = el);
export const savedScroll = (key: string) => entries.get(key)?.scroll ?? 0;

/** A lazy detail can reveal after the shell's first scroll restoration was clamped. */
export function useRestoreDetailScroll() {
  useLayoutEffect(() => {
    scroller?.scrollTo(0, savedScroll(useUi.getState().key));
  }, []);
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

interface At {
  key: string;
  idx: number;
}

type ViewLoader = (view: View) => Promise<void>;
let preloadView: ViewLoader = () => Promise.resolve();

const initialRoute: Route = { view: "home" };
const initialKey = newEntry(initialRoute);
history.scrollRestoration = "manual";
history.replaceState({ key: initialKey, idx: 0 }, "");

// Keys by history index; past `at.idx` are the forward entries.
const stack: string[] = [initialKey];
// Where history is now; store state catches up once the target view's chunk has loaded.
let pending: At = { key: initialKey, idx: 0 };
let shown: At = pending;

// Load the next view's chunk first, then swap: the old view stays up until the new one can render,
// never an empty Suspense frame in between.
function go(next: At) {
  pending = next;
  const swap = () => {
    if (pending !== next) return; // a later navigation won the race
    const prev = entries.get(shown.key);
    if (prev && scroller) prev.scroll = scroller.scrollTop;
    if (stack[shown.idx] !== shown.key) entries.delete(shown.key);
    shown = next;
    startTransition(() => {
      useUi.setState({
        key: next.key,
        idx: next.idx,
        route: entries.get(next.key)!.route,
        canBack: next.idx > 0,
        canForward: next.idx < stack.length - 1,
        previous: next.idx > 0 ? entries.get(stack[next.idx - 1])?.route : undefined,
      });
    });
  };
  preloadView(entries.get(next.key)!.route.view).then(swap, swap);
}

export const useUi = create<UiState>((set) => ({
  key: initialKey,
  idx: 0,
  route: initialRoute,
  canBack: false,
  canForward: false,
  previous: undefined,
  newInstanceOpen: false,

  navigate: (view: View, detail: Omit<Route, "view"> = {}) => {
    const route = { view, ...detail };
    const cur = entries.get(pending.key)!;
    if (sameRoute(cur.route, route)) return;
    // Within a section the list stays mounted under the detail page, so its filters carry over.
    const key = newEntry(route, view === cur.route.view ? cur.ui.getState() : undefined);
    const idx = pending.idx + 1;
    for (const dead of stack.splice(idx)) if (dead !== shown.key) entries.delete(dead);
    stack.push(key);
    history.pushState({ key, idx }, "");
    go({ key, idx });
  },

  // With nothing behind a detail page, Back still leads somewhere: up to its parent or section.
  back: () => {
    if (pending.idx > 0) {
      history.back();
    } else {
      const cur = entries.get(pending.key)!.route;
      if (cur.content && cur.instance) useUi.getState().navigate(cur.view, { instance: cur.instance });
      else useUi.getState().navigate(cur.view);
    }
  },

  forward: () => {
    if (pending.idx < stack.length - 1) history.forward();
  },

  openNewInstance: () => set({ newInstanceOpen: true }),
  closeNewInstance: () => set({ newInstanceOpen: false }),
}));

/** Binds global history/keyboard/mouse navigation listeners once at the app shell level. */
export function useUiInit(load: ViewLoader) {
  useLayoutEffect(() => {
    preloadView = load;
    return () => { preloadView = () => Promise.resolve(); };
  }, [load]);

  useEffect(() => {
    const { back, forward } = useUi.getState();
    const onPop = (e: PopStateEvent) => {
      let next = e.state as At | null;
      // An entry from before a reload: its screen is gone, start over at Home.
      if (!next || !entries.has(next.key)) next = { key: newEntry({ view: "home" }), idx: next?.idx ?? 0 };
      stack[next.idx] = next.key;
      go(next);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) back();
      else if (e.button === 4) forward();
      else return;
      e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const route = entries.get(pending.key)!.route;
      if (e.altKey && e.key === "ArrowLeft") back();
      else if (e.altKey && e.key === "ArrowRight") forward();
      // Esc leaves a detail page, unless something on it (a field, a dialog, an open select) claims the key.
      else if (e.key === "Escape" && (route.instance || route.pack || route.content) && !e.defaultPrevented && !typing(e.target) && !document.querySelector("dialog[open]")) back();
      else return;
      e.preventDefault();
    };
    addEventListener("popstate", onPop);
    addEventListener("mouseup", onMouse);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("popstate", onPop);
      removeEventListener("mouseup", onMouse);
      removeEventListener("keydown", onKey);
    };
  }, []);
}

/** Key of the history entry on screen; scroll is restored per key. */
export const useRouteKey = () => useUi((s) => s.key);

/** `useState` remembered by the current history entry: Back returns to it as it was left. `key` is unique per screen. */
export function useRouteState<T>(key: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const entry = useRouteKey();
  const ui = entries.get(entry)!.ui;
  const value = useStore(ui, (state) => key in state ? state[key] as T : initial);
  const set = useCallback(
    (next: SetStateAction<T>) =>
      ui.setState((state) => {
        const previous = key in state ? state[key] as T : initial;
        const value = typeof next === "function" ? (next as (p: T) => T)(previous) : next;
        return Object.is(previous, value) ? state : { [key]: value };
      }),
    [ui, key, initial]
  );
  return [value, set];
}
