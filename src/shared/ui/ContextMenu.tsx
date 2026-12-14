import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { copyText, readClipboard, writeClipboard } from "@/shared/lib/clipboard";
import { errorMessage } from "@/shared/lib/format";
import { MenuList, type MenuItem } from "./Menu";
import { toast } from "./Toast";

interface OpenMenu {
  target: HTMLElement;
  label: string;
  items: MenuItem[];
  point: { x: number; y: number };
  keyboard: boolean;
  field?: HTMLInputElement | HTMLTextAreaElement;
  previousFocus: Element | null;
  scrollPositions: Map<Element, [top: number, left: number]>;
}

const useMenu = create<{ menu: OpenMenu | null }>(() => ({ menu: null }));
const setMenu = (menu: OpenMenu | null) => useMenu.setState({ menu });
const margin = 8;
const isMenuKey = (event: Pick<KeyboardEvent, "key" | "shiftKey">) =>
  event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");

function openMenu(target: HTMLElement, label: string, items: MenuItem[], point?: OpenMenu["point"], field?: OpenMenu["field"]) {
  if (!items.length) return;
  const rect = target.getBoundingClientRect();
  const previousFocus = document.activeElement;
  const scrollPositions = new Map<Element, [number, number]>();
  for (let element: Element | null = target; element; element = element.parentElement) {
    scrollPositions.set(element, [element.scrollTop, element.scrollLeft]);
  }
  dispatchEvent(new Event("launcher-context-open"));
  setMenu({ target, label, items, point: point ?? { x: rect.left, y: rect.bottom }, keyboard: !point, field, previousFocus, scrollPositions });
}

export function useContextMenuIn(container: RefObject<HTMLElement | null>) {
  return useMenu(({ menu }) => !!menu && !!container.current?.contains(menu.target));
}

export function contextActions(label: string, items: MenuItem[] | ((target: EventTarget) => MenuItem[])) {
  const actions = (target: EventTarget) => typeof items === "function" ? items(target) : items;
  return {
    onContextMenu(event: ReactMouseEvent<HTMLElement>) {
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      if (event.target instanceof HTMLDialogElement && event.button === 2) {
        const { left, right, top, bottom } = event.target.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) return;
      }
      event.preventDefault();
      event.stopPropagation();
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>("button:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])") : null;
      openMenu(target && event.currentTarget.contains(target) ? target : event.currentTarget, label, actions(event.target),
        event.button === 0 && !event.clientX && !event.clientY ? undefined : { x: event.clientX, y: event.clientY });
    },
    onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
      if (!isMenuKey(event) || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      openMenu(event.target instanceof HTMLElement ? event.target : event.currentTarget, label, actions(event.target));
    },
  };
}

function fieldItems(field: HTMLInputElement | HTMLTextAreaElement): MenuItem[] {
  const { selectionStart: start, selectionEnd: end, value } = field;
  const selected = start !== null && end !== null && start !== end;
  const password = field instanceof HTMLInputElement && (field.type === "password" || field.hasAttribute("data-secret"));
  const sameField = () => field.isConnected && document.activeElement === field && !field.disabled && !field.readOnly &&
    field.value === value && field.selectionStart === start && field.selectionEnd === end;
  const items: MenuItem[] = [];
  if (!password) {
    if (!field.readOnly) items.push({ icon: "content_cut", label: "Cut", disabled: !selected, onSelect: async () => {
      if (!sameField()) return;
      try {
        await writeClipboard(value.slice(start!, end!));
      } catch {
        toast("Could not cut to clipboard", "critical");
        return;
      }
      if (sameField() && !document.execCommand("delete")) toast("Could not remove the selected text", "critical");
    } });
    items.push({ icon: "content_copy", label: "Copy", disabled: !selected, onSelect: () => copyText(value.slice(start!, end!)) });
  }
  if (!field.readOnly) items.push({ icon: "content_paste", label: "Paste", onSelect: async () => {
    try {
      const text = await readClipboard();
      if (text && sameField() && !document.execCommand("insertText", false, text)) toast("Could not paste into this field", "critical");
    } catch {
      toast("Could not paste from clipboard", "critical");
    }
  } });
  items.push({ icon: "select_all", label: "Select all", disabled: !value, onSelect: () => field.select() });
  return items;
}

function handleText(target: HTMLElement, point?: OpenMenu["point"]) {
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement &&
    (target.selectionStart !== null || target.type === "number" || target.type === "email"))) {
    if (!target.disabled) {
      target.focus({ preventScroll: true });
      openMenu(target, "Text editing", fieldItems(target), point, target);
    }
    return true;
  }
  const selection = getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const onSelection = point
    ? Array.from(range.getClientRects()).some((r) => point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom)
    : target.contains(range.commonAncestorContainer);
  if (!onSelection) return false;
  const text = selection.toString();
  const items: MenuItem[] = [{ icon: "content_copy", label: "Copy selection", onSelect: () => copyText(text) }];
  // Logs can also act on the line and the entire source.
  if (target.closest("[data-log-context]")) return false;
  openMenu(target, "Selected text", items, point);
  return true;
}

export function ContextMenu({ route }: { route: string }) {
  const menu = useMenu((state) => state.menu);
  const sequence = useId();
  useLayoutEffect(() => setMenu(null), [route]);

  useEffect(() => {
    const rightClick = (event: MouseEvent) => {
      event.preventDefault();
      setMenu(null);
      if (!(event.target instanceof HTMLElement)) return;
      const point = event.button === 0 && !event.clientX && !event.clientY ? undefined : { x: event.clientX, y: event.clientY };
      if (handleText(event.target, point)) event.stopPropagation();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (!isMenuKey(event) || !(event.target instanceof HTMLElement)) return;
      if (handleText(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const hidden = (event: Event) => {
      const current = useMenu.getState().menu;
      if (event.target instanceof HTMLDialogElement && current?.target.closest("dialog") === event.target) setMenu(null);
    };
    document.addEventListener("contextmenu", rightClick, true);
    document.addEventListener("keydown", keyboard, true);
    document.addEventListener("close", hidden, true);
    return () => {
      document.removeEventListener("contextmenu", rightClick, true);
      document.removeEventListener("keydown", keyboard, true);
      document.removeEventListener("close", hidden, true);
    };
  }, []);

  return menu && <OpenContextMenu key={menu.label + sequence} menu={menu} id={sequence} />;
}

function reportActionError(error: unknown) {
  toast(errorMessage(error) || "Could not complete the action", "critical");
}

function OpenContextMenu({ menu, id }: { menu: OpenMenu; id: string }) {
  const { items, target, point, keyboard, field } = menu;
  const list = useRef<HTMLUListElement>(null);
  const enabled = items.flatMap((item, index) => item.disabled ? [] : [index]);
  const [active, setActive] = useState(-1);

  function close(restore = false) {
    if (useMenu.getState().menu !== menu) return;
    setMenu(null);
    if (!restore || field) return;
    const focus = keyboard && target.matches("button, a[href], [tabindex]") ? target : menu.previousFocus;
    if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true });
  }

  function pick(index: number) {
    if (!target.isConnected || items[index]?.disabled) return close();
    close(true);
    try {
      void Promise.resolve(items[index].onSelect()).catch(reportActionError);
    } catch (error) {
      reportActionError(error);
    }
  }

  useLayoutEffect(() => {
    const el = list.current!;
    setActive(keyboard ? enabled[0] ?? -1 : -1);
    el.style.maxHeight = `${innerHeight - margin * 2}px`;
    const { offsetWidth: width, offsetHeight: height } = el;
    const left = point.x + width <= innerWidth - margin ? point.x : point.x - width;
    const top = point.y + height <= innerHeight - margin ? point.y : point.y - height;
    el.style.left = `${Math.max(margin, Math.min(left, innerWidth - width - margin))}px`;
    el.style.top = `${Math.max(margin, Math.min(top, innerHeight - height - margin))}px`;
    if (!field) el.focus({ preventScroll: true });
  }, [menu]);

  useLayoutEffect(() => {
    if (!field) return;
    // Keep edit-on-blur fields focused while exposing the popup and its active command.
    const attributes = ["aria-haspopup", "aria-controls", "aria-activedescendant"] as const;
    const previous = attributes.map((name) => [name, field.getAttribute(name)] as const);
    field.setAttribute("aria-haspopup", "menu");
    field.setAttribute("aria-controls", id);
    return () => {
      for (const [name, value] of previous) {
        if (value === null) field.removeAttribute(name);
        else field.setAttribute(name, value);
      }
    };
  }, [field, id]);

  useLayoutEffect(() => {
    if (field) {
      if (active >= 0) field.setAttribute("aria-activedescendant", `${id}-${active}`);
      else field.removeAttribute("aria-activedescendant");
    }
    const el = list.current;
    const item = el?.children[active] as HTMLElement | undefined;
    if (!el || !item) return;
    if (item.offsetTop < el.scrollTop) el.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = item.offsetTop + item.offsetHeight - el.clientHeight;
    }
  }, [active, menu, field, id]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && !list.current?.contains(event.target)) close();
    };
    const dismiss = () => close(true);
    const scrolled = (event: Event) => {
      const scroller = event.target === document || event.target === window ? document.scrollingElement : event.target;
      if (!(scroller instanceof Element)) return;
      // Scroll events can arrive after layout has already positioned a newly opened menu.
      const openedAt = menu.scrollPositions.get(scroller);
      if (openedAt && (scroller.scrollTop !== openedAt[0] || scroller.scrollLeft !== openedAt[1])) dismiss();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") return close(true);
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Escape"].includes(event.key)) {
        if (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete") close(true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return close(true);
      if (!enabled.length) return;
      if (event.key === "Home") return setActive(enabled[0]);
      if (event.key === "End") return setActive(enabled[enabled.length - 1]);
      if (event.key === "Enter" || event.key === " ") return active >= 0 ? pick(active) : undefined;
      const index = enabled.indexOf(active);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(enabled[index < 0 && step === -1 ? enabled.length - 1 : (index + step + enabled.length) % enabled.length]);
    };
    addEventListener("pointerdown", outside, true);
    addEventListener("focusin", outside, true);
    addEventListener("scroll", scrolled, true);
    addEventListener("resize", dismiss);
    addEventListener("blur", dismiss);
    addEventListener("keydown", onKey, true);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("focusin", outside, true);
      removeEventListener("scroll", scrolled, true);
      removeEventListener("resize", dismiss);
      removeEventListener("blur", dismiss);
      removeEventListener("keydown", onKey, true);
    };
  }, [menu, active]);

  return createPortal(
    <MenuList id={id} label={menu.label} list={list} items={items} active={active} onActive={setActive} onSelect={pick} context />,
    target.closest("dialog[open]") ?? document.body,
  );
}
