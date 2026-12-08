import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/lib/cx";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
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

/** Overflow action menu behind an icon button; reuses the Select list look. Focus stays on the trigger. */
export function Menu({ label, items, icon = "more_horiz" }: { label: string; items: MenuItem[]; icon?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<{ style: CSSProperties; up: boolean }>();
  const enabled = items.flatMap((it, i) => (it.disabled ? [] : [i]));

  function show(first: number) {
    const r = btn.current!.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12;
    const up = below < 280 && r.top - 12 > below;
    setPlace({
      up,
      style: { right: innerWidth - r.right, minWidth: 200, ...(up ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }) },
    });
    setActive(first);
    setOpen(true);
  }

  function pick(i: number) {
    setOpen(false);
    if (!items[i].disabled) items[i].onSelect();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const close = () => setOpen(false);
    addEventListener("pointerdown", outside, true);
    addEventListener("contextmenu", close, true);
    addEventListener("launcher-context-open", close);
    addEventListener("scroll", close, true);
    addEventListener("resize", close);
    addEventListener("blur", close);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("contextmenu", close, true);
      removeEventListener("launcher-context-open", close);
      removeEventListener("scroll", close, true);
      removeEventListener("resize", close);
      removeEventListener("blur", close);
    };
  }, [open]);

  function onKeyDown(e: KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(e.key === "ArrowUp" ? enabled.at(-1)! : enabled[0]); }
      return;
    }
    const step = (d: number) => {
      e.preventDefault();
      const at = enabled.indexOf(active);
      setActive(enabled[(at + d + enabled.length) % enabled.length]);
    };
    switch (e.key) {
      case "ArrowDown": return step(1);
      case "ArrowUp": return step(-1);
      case "Home": e.preventDefault(); return setActive(enabled[0]);
      case "End": e.preventDefault(); return setActive(enabled.at(-1)!);
      case "Enter": case " ": e.preventDefault(); return active >= 0 && pick(active);
      case "Escape": e.preventDefault(); e.stopPropagation(); return setOpen(false);
      case "Tab": return setOpen(false);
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
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show(-1))}
        onKeyDown={onKeyDown}
      />
      {open && place && createPortal(
        <MenuList id={id} label={label} list={list} items={items} active={active} onActive={setActive}
          onSelect={pick} style={place.style} up={place.up} />,
        document.body,
      )}
    </>
  );
}

export function MenuList({ id, label, list, items, active, onActive, onSelect, style, up, context }: {
  id: string;
  label: string;
  list: Ref<HTMLUListElement>;
  items: MenuItem[];
  active: number;
  onActive(index: number): void;
  onSelect(index: number): void;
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
      aria-activedescendant={context && active >= 0 ? `${id}-${active}` : undefined}
      tabIndex={context ? -1 : undefined}
      className={cx(s.list, s.menu, up && s.up, context && s.context)}
      style={style}
      onPointerDown={(e) => e.preventDefault()}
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
