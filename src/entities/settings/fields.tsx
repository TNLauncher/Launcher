import type { ReactNode } from "react";
import { Icon } from "@/shared/ui";
import { cx } from "@/shared/lib/cx";
import s from "./fields.module.css";

// Keep in sync with Settings::default() in src-tauri/src/models/settings.rs.
export const DEFAULT_JVM_ARGS =
  "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC";

export function RamSlider({ value, onChange }: { value: number; onChange(mb: number): void }) {
  return (
    <div className={cx(s.settingControl, s.col)}>
      <div className={s.settingControl}>
        <input
          className={s.range}
          type="range" min={1} max={16} step={0.5} aria-label="RAM in gigabytes"
          value={value / 1024}
          onChange={(e) => onChange(Math.round(parseFloat(e.target.value) * 1024))}
        />
        <span className={cx(s.ramChip, "mono")}>{value} MB</span>
      </div>
      <div className={cx(s.ticks, "mono")}>
        {[1, 4, 8, 12, 16].map((gb) => (
          <span key={gb} style={{ left: `${((gb - 1) / 15) * 100}%` }}>{gb} GB</span>
        ))}
      </div>
    </div>
  );
}

export function Group({ icon, title, aside, children }: { icon: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className={s.groupHead}>
        <div><Icon name={icon} /><h2>{title}</h2></div>
        {aside && <span className="mono subtle">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

export function Row({ label, hint, top, children }: { label: string; hint: string; top?: boolean; children: ReactNode }) {
  return (
    <div className={cx(s.setting, top && s.top)}>
      <div className={s.settingLabel}><strong>{label}</strong><span>{hint}</span></div>
      {children}
    </div>
  );
}
