import { useId, useLayoutEffect, useRef, type DialogHTMLAttributes, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/shared/lib/cx";
import s from "./Dialog.module.css";

interface Props extends Omit<DialogHTMLAttributes<HTMLDialogElement>, "open" | "title" | "onClose" | "onSubmit"> {
  open: boolean;
  /** Esc or the caller's close action. */
  onClose(): void;
  /** With a title the body is a form: heading row, children, actions. Without one it is a bare modal. */
  title?: ReactNode;
  /** Right side of the heading row. */
  aside?: ReactNode;
  actions?: ReactNode;
  onSubmit?(e: FormEvent<HTMLFormElement>): void;
}

/** Native <dialog>: focus trap, Esc and top layer for free. */
export function Dialog({ open, onClose, title, aside, actions, onSubmit, className, children, ...rest }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      delete d.dataset.closing;
      if (!d.open) d.showModal();
      return;
    }
    if (!d.open) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      d.close();
      return;
    }
    // Keep the dialog in the top layer during its exit. Reopening cancels the pending close.
    d.dataset.closing = "";
    const timer = setTimeout(() => d.close(), 220);
    return () => clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    const d = ref.current;
    return () => { if (d?.open) d.close(); };
  }, []);

  return createPortal(
    <dialog ref={ref} className={cx(s.dialog, className)} aria-labelledby={title ? titleId : undefined}
      // Esc asks the owner to close, so it gets the same exit animation as Cancel.
      onCancel={(e) => (e.preventDefault(), onClose())} {...rest}>
      {title ? (
        <form method="dialog" className={s.form} onSubmit={(e) => (e.preventDefault(), e.stopPropagation(), onSubmit?.(e))}>
          <div className={s.head}>
            <h2 id={titleId}>{title}</h2>
            {aside}
          </div>
          {children}
          {actions && <div className={s.actions}>{actions}</div>}
        </form>
      ) : (
        children
      )}
    </dialog>,
    document.body
  );
}

/** Muted paragraph for dialog copy. */
export function DialogText({ children }: { children: ReactNode }) {
  return <p className={s.text}>{children}</p>;
}
