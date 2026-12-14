import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/shared/lib/cx";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { toast } from "./Toast";
import { errorMessage } from "@/shared/lib/format";
import s from "./Select.module.css";

export interface MenuItem {
  icon: string;
  label: string;
  onSelect(): void | Promise<unknown>;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a divider above this item. */
  divide?: boolean;
}

/** Overflow action menu behind an icon button. */
export function Menu({ label, items, icon = "more_horiz" }: { label: string; items: MenuItem[]; icon?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<{ style: CSSProperties; up: boolean; host: Element }>();
  const enabled = items.flatMap((it, i) => (it.disabled ? [] : [i]));

  function show(first: number) {
    const r = btn.current!.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 280 && above > below;
    setPlace({
      up,
      host: btn.current!.closest("dialog") ?? document.body,
      style: {
        right: Math.max(8, Math.min(innerWidth - r.right, innerWidth - 208)),
        minWidth: "min(200px, calc(100vw - 16px))",
        maxHeight: Math.min(320, up ? above : below),
        ...(up ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      },
    });
    setActive(first);
    setOpen(true);
  }

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) btn.current?.focus({ preventScroll: true });
  }

  async function pick(i: number) {
    if (!items[i] || items[i].disabled) return;
    close(true);
    try {
      await items[i].onSelect();
    } catch (error) {
      toast(errorMessage(error) || "Could not complete the action", "critical");
    }
  }

  useLayoutEffect(() => {
    if (open) list.current?.focus({ preventScroll: true });
  }, [open]);

  useLayoutEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const dismiss = () => close(document.activeElement === list.current);
    const scrolled = (e: Event) => { if (!list.current?.contains(e.target as Node)) dismiss(); };
    addEventListener("pointerdown", outside, true);
    addEventListener("focusin", outside);
    addEventListener("contextmenu", dismiss, true);
    addEventListener("launcher-context-open", dismiss);
    addEventListener("scroll", scrolled, true);
    addEventListener("resize", dismiss);
    addEventListener("blur", dismiss);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("focusin", outside);
      removeEventListener("contextmenu", dismiss, true);
      removeEventListener("launcher-context-open", dismiss);
      removeEventListener("scroll", scrolled, true);
      removeEventListener("resize", dismiss);
      removeEventListener("blur", dismiss);
    };
  }, [open]);

  function onTriggerKey(e: KeyboardEvent) {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        show((e.key === "ArrowUp" ? enabled.at(-1) : enabled[0]) ?? -1);
      }
    }
  }

  function onMenuKey(e: KeyboardEvent) {
    const step = (d: number) => {
      e.preventDefault();
      const at = enabled.indexOf(active);
      if (enabled.length) setActive(enabled[at < 0 && d === -1 ? enabled.length - 1 : (at + d + enabled.length) % enabled.length]);
    };
    switch (e.key) {
      case "ArrowDown": return step(1);
      case "ArrowUp": return step(-1);
      case "Home": e.preventDefault(); return setActive(enabled[0] ?? -1);
      case "End": e.preventDefault(); return setActive(enabled.at(-1) ?? -1);
      case "Enter": case " ": e.preventDefault(); return void pick(active);
      case "Escape": e.preventDefault(); e.stopPropagation(); return close(true);
      case "Tab": return close(true);
    }
  }

  return (
    <>
      <IconButton
        ref={btn}
        icon={icon}
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(true) : show(enabled[0] ?? -1))}
        onKeyDown={onTriggerKey}
      />
      {open && place && createPortal(
        <MenuList id={id} label={label} list={list} items={items} active={active} onActive={setActive}
          onSelect={pick} onKeyDown={onMenuKey} style={place.style} up={place.up} />,
        place.host,
      )}
    </>
  );
}

export function MenuList({ id, label, list, items, active, onActive, onSelect, onKeyDown, style, up, context }: {
  id: string;
  label: string;
  list: Ref<HTMLUListElement>;
  items: MenuItem[];
  active: number;
  onActive(index: number): void;
  onSelect(index: number): void;
  onKeyDown?(event: KeyboardEvent<HTMLUListElement>): void;
  style?: CSSProperties;
  up?: boolean;
  context?: boolean;
}) {
  return (
    <ul
      ref={list}
      id={id}
      role="menu"
      aria-label={label}
      aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      tabIndex={-1}
      className={cx(s.list, s.menu, up && s.up, context && s.context)}
      style={style}
      onPointerDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      {items.map((item, index) => (
        <li
          key={item.label}
          id={`${id}-${index}`}
          role="menuitem"
          aria-disabled={item.disabled || undefined}
          data-active={index === active || undefined}
          data-danger={item.danger || undefined}
          data-divide={item.divide || undefined}
          onPointerMove={() => onActive(item.disabled ? -1 : index)}
          onPointerLeave={() => onActive(-1)}
          onClick={(event) => {
            event.stopPropagation();
            if (!item.disabled) onSelect(index);
          }}
        >
          <Icon name={item.icon} />
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}
