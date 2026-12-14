import { contextActions, useContextMenuIn } from "@/components/ui/ContextMenu";
import type { MenuItem } from "@/components/ui/Menu";
import { copyText } from "@/lib/clipboard";
import { useQuery } from "@tanstack/react-query";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { launcher } from "@/api/launcher";
import { EmptyState, Icon, IconButton, Pill, PillGroup } from "@/components/ui";
import { cx } from "@/lib/cx";
import { compact, errorMessage } from "@/lib/format";
import { appendRow, emptyRows, gameLogs, useGameLog, type LogRow, type LogRows } from "@/store/gameLogs";
import { useLauncher } from "@/store/LauncherContext";
import { useInstanceTabFocus } from "@/store/instanceTab";
import s from "./logs.module.css";

type Kind = "log" | "crash";
type Filter = "all" | "warn" | "error";
const EMPTY = emptyRows();

const SOURCES: Record<Kind, { label: string; icon: string }> = {
  log: { label: "Game log", icon: "description" },
  crash: { label: "Crash report", icon: "heart_broken" },
};
const PAGE = 200;

const ERROR = /[[/](ERROR|FATAL|SEVERE)\]|^(\S+\.)?\S*(Exception|Error)(:|$)/;
const WARN = /[[/]WARN(ING)?\]/;
/** Stack frames and `Caused by` lines belong to the line they follow. */
const CONTINUES = /^\s+at |^\s*\.\.\. \d+ more|^Caused by: |^\s+Suppressed: /;

/** Crash reports aren't log4j: each line's level, a stack trace taking the level of the line that threw it. */
function classify(text: string): LogRows {
  const rows = emptyRows();
  let last: LogRow["level"] = "info";
  text.replace(/\n$/, "").split("\n").forEach((raw, index) => {
    last = CONTINUES.test(raw) ? last : ERROR.test(raw) ? "error" : WARN.test(raw) ? "warn" : "info";
    appendRow(rows, { n: index + 1, raw, level: last });
  });
  return rows;
}

/** The game log and crash report of one instance. Sharing them is left to plugins (mclogs adds a tab). */
export function Logs({ instanceId }: { instanceId: string }) {
  const log = useGameLog(instanceId);
  const layout = useRef<HTMLDivElement>(null);
  const requested = useInstanceTabFocus(instanceId);
  const failure = useLauncher((st) => st.error?.id === instanceId ? st.error : null);
  useEffect(() => {
    if (!requested || requested === "logs") layout.current?.scrollIntoView({ block: "nearest" });
  }, [instanceId, requested, failure]);
  const running = useLauncher((st) => st.snapshot?.running.includes(instanceId) ?? false);
  // A finished session may leave a new crash report.
  const crash = useQuery({ queryKey: ["crash-report", instanceId, running], queryFn: () => launcher.readCrashReport(instanceId) });
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState<Kind | null>(null);

  useEffect(() => {
    gameLogs.load(instanceId).catch((e) => setLoadError(errorMessage(e)));
  }, [instanceId]);

  const crashRows = useMemo(() => crash.data?.trim() ? classify(crash.data) : EMPTY, [crash.data]);
  const rows: Record<Kind, LogRows> = { log: log ?? EMPTY, crash: crashRows };
  // A crash is what you look at first.
  const selected: Kind = picked === "log" || !crashRows.all.length ? "log" : "crash";

  return (
    <div ref={layout} className={s.layout}>
      <section className={s.pane} aria-labelledby="logs-title">
        <div className={s.head}>
          <h3 id="logs-title">Logs</h3>
          <p>What the game printed in its last session.</p>
        </div>
        <ul className={s.sources}>
          {(["log", "crash"] as const).map((kind) =>
            kind === "crash" && !crashRows.all.length ? null : (
              <Source key={kind} kind={kind} rows={rows[kind].all} selected={selected === kind} onSelect={() => setPicked(kind)} />
            )
          )}
        </ul>
      </section>
      <Preview key={selected} title={SOURCES[selected].label} rows={rows[selected]} error={selected === "log" ? loadError : ""} />
    </div>
  );
}

interface SourceProps { kind: Kind; rows: LogRow[]; selected: boolean; onSelect(): void }

function Source({ kind, rows, selected, onSelect }: SourceProps) {
  const lines = rows.length;
  const { label, icon } = SOURCES[kind];
  const meta = kind === "log" ? (lines ? `Last session · ${lines.toLocaleString()} lines` : "Nothing yet: launch the game first") : `From the last crash · ${lines.toLocaleString()} lines`;
  const actions = contextActions(`${label} actions`, [
    { icon: "description", label: kind === "log" ? "Open log" : "Open crash report", onSelect },
    { icon: "content_copy", label: "Copy all", disabled: !lines, onSelect: () => copyText(logText(rows)) },
  ]);
  return (
    <li>
      <button type="button" className={cx(s.source, s[kind])} aria-current={selected} title={`Preview the ${label.toLowerCase()}`}
        onClick={onSelect} {...actions}>
        <span className={s.mark}><Icon name={icon} /></span>
        <span className={s.text}>
          <b>{label}</b>
          <span>{meta}</span>
        </span>
      </button>
    </li>
  );
}

const logText = (rows: LogRow[]) => rows.map((row) => row.raw).join("\n");

function Preview({ title, rows, error }: { title: string; rows: LogRows; error: string }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [anchor, setAnchor] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const menuOpen = useContextMenuIn(scroller);
  const active = rows[filter].length ? filter : "all";
  const matching = rows[active];
  // Older pages stay on the same line numbers while new output arrives.
  let stop = matching.length;
  if (anchor !== null) {
    let low = 0;
    while (low < stop) {
      const middle = Math.floor((low + stop) / 2);
      if (matching[middle].n <= anchor) low = middle + 1;
      else stop = middle;
    }
    stop ||= Math.min(PAGE, matching.length);
  }
  const start = Math.max(0, stop - PAGE);
  const firstOnPage = matching[start]?.n;
  const lastOnPage = matching[stop - 1]?.n;
  const shown = useMemo(() => matching.slice(start, stop), [matching, start, stop, firstOnPage, lastOnPage]);
  const liveDisplay = { shown, start, stop, count: matching.length };
  const previous = useRef(liveDisplay);
  const display = menuOpen ? previous.current : liveDisplay;
  const stick = useRef(true);
  useLayoutEffect(() => {
    if (!menuOpen) previous.current = liveDisplay;
  });
  useLayoutEffect(() => {
    if (!menuOpen && scroller.current && anchor === null && stick.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
    }
  }, [menuOpen, shown, anchor]);

  function page(endLine: number | null) {
    stick.current = endLine === null;
    if (scroller.current) scroller.current.scrollTop = endLine === null ? scroller.current.scrollHeight : 0;
    setAnchor(endLine);
  }

  return (
    <section className={cx(s.pane, s.viewer)} aria-label={title}>
      <header className={s.viewerHead}>
        <h3>{title}</h3>
        <PillGroup label="Show">
          {([["all", "All"], ["warn", "Warnings"], ["error", "Errors"]] as const).map(([f, label]) => (
            <Pill key={f} tone={f === "all" ? undefined : f} pressed={active === f} disabled={f !== "all" && !rows[f].length} onClick={() => { setFilter(f); page(null); }} count={compact(rows[f].length)}>
              {label}
            </Pill>
          ))}
        </PillGroup>
        {display.shown.length > 0 && (display.count > PAGE || anchor !== null) && (
          <nav className={s.paging} aria-label="Log pages">
            <IconButton icon="chevron_left" label="Older lines" disabled={!display.start} onClick={() => page(matching[display.start - 1].n)} />
            <span className="mono">{display.shown[0].n}–{display.shown.at(-1)?.n}</span>
            <IconButton icon="chevron_right" label="Newer lines" disabled={anchor === null} onClick={() => page(matching[display.stop + PAGE - 1]?.n ?? null)} />
            <IconButton icon="vertical_align_bottom" label="Latest lines" onClick={() => page(null)} />
          </nav>
        )}
      </header>
      {error && <p className={s.loadError}>Could not read the last log: {error}</p>}
      {rows.all.length ? (
        <div className={cx(s.lines, "selectable")} ref={scroller} role="log" tabIndex={0} data-log-context
          {...contextActions(`${title} actions`, (target) => {
            const items: MenuItem[] = [];
            const selection = getSelection();
            if (selection?.anchorNode && selection.focusNode && scroller.current?.contains(selection.anchorNode) &&
              scroller.current.contains(selection.focusNode) && !selection.isCollapsed) {
              const text = selection.toString();
              items.push({ icon: "content_copy", label: "Copy selection", onSelect: () => copyText(text) });
            }
            const line = target instanceof Element ? target.closest<HTMLElement>("[data-line]") : null;
            const row = line && display.shown.find((row) => row.n === Number(line.dataset.line));
            if (row) items.push({ icon: "content_copy", label: "Copy line", onSelect: () => copyText(row.raw) });
            return [...items,
              { icon: "content_copy", label: "Copy visible lines", onSelect: () => copyText(logText(display.shown)) },
              { icon: "content_copy", label: "Copy all", onSelect: () => copyText(logText(rows.all)) },
            ];
          })}
          onScroll={(e) => (stick.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}>
          {display.shown.map((row) => <Line key={row.n} {...row} />)}
        </div>
      ) : (
        <EmptyState icon="article">Nothing to show yet. Launch the game and its log appears here.</EmptyState>
      )}
    </section>
  );
}

// Memoized: a log line never changes, so live output renders only the new lines.
const Line = memo(function Line({ n, raw, level }: LogRow) {
  return (
    <div className={cx(s.ln, s[level])} data-line={n}>
      <span>{n}</span>
      <span>{raw || " "}</span>
    </div>
  );
});
