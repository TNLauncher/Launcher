import { cx } from "@/shared/lib/cx";
import s from "./Skeleton.module.css";

export function Skeleton({ height, width, className }: { height?: number | string; width?: number | string; className?: string }) {
  return <div className={cx(s.skeleton, className)} style={{ height, width }} />;
}

export function Loading({ children }: { children: string }) {
  return <p className={s.loading} role="status">{children}</p>;
}
