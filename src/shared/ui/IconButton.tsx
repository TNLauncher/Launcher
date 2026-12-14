import type { ButtonHTMLAttributes, Ref } from "react";
import { cx } from "@/shared/lib/cx";
import { Icon } from "./Icon";
import s from "./IconButton.module.css";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  ref?: Ref<HTMLButtonElement>;
  icon: string;
  /** Accessible name and tooltip. */
  label: string;
  variant?: "default" | "danger" | "overlay";
  /** Filled glyph, e.g. a set star. */
  fill?: boolean;
}

export function IconButton({ icon, label, variant = "default", fill, className, type = "button", title, ...rest }: Props) {
  return (
    <button type={type} className={cx(s.btn, s[variant], className)} aria-label={label} title={title ?? label} {...rest}>
      <Icon name={icon} fill={fill} />
    </button>
  );
}
