// Game output is collected outside React, with a bounded in-memory tail. The full log remains on disk.
import { useCallback, useSyncExternalStore } from "react";
import { launcher } from "@/shared/api/launcher";
import { broadcast } from "@/shared/api/pluginBridge";

export type Level = "debug" | "info" | "warn" | "error";
export type LogRow = { n: number; raw: string; level: Level };
export type LogRows = Record<"all" | "warn" | "error", LogRow[]>;

interface Session {
  rows: LogRows;
  chars: number;
  rev: number;
  reading?: Promise<void>;
}

const MAX_SESSIONS = 6;
const MAX_LINES = 20_000;
const MAX_CHARS = 2 * 1024 * 1024;
const HEADER = /^\[\d\d:\d\d:\d\d\] \[[^\]]*\/([A-Z]+)\]/;
const LEVELS: Record<string, Level> = { TRACE: "debug", DEBUG: "debug", INFO: "info", WARN: "warn", ERROR: "error", FATAL: "error" };

export const emptyRows = (): LogRows => ({ all: [], warn: [], error: [] });

export function appendRow(rows: LogRows, row: LogRow) {
  rows.all.push(row);
  if (row.level === "warn" || row.level === "error") rows[row.level].push(row);
}

const sessions = new Map<string, Session>();
const watched = new Map<string, number>();
const stopping = new Set<string>();
const listeners = new Set<() => void>();
const dirty = new Set<Session>();
let frame = 0;
let revision = 0;

function publish() {
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    for (const session of dirty) session.rev = ++revision;
    dirty.clear();
    listeners.forEach((listener) => listener());
  });
}

function forget(id: string) {
  const session = sessions.get(id);
  if (session) dirty.delete(session);
  sessions.delete(id);
}

function session(id: string): Session {
  const current = sessions.get(id) ?? { rows: emptyRows(), chars: 0, rev: ++revision };
  sessions.delete(id);
  sessions.set(id, current);
  if (sessions.size > MAX_SESSIONS) {
    for (const key of sessions.keys()) {
      if (key === id || watched.has(key)) continue;
      forget(key);
      break;
    }
  }
  return current;
}

function push(session: Session, raw: string, err: boolean) {
  const { rows } = session;
  const last = rows.all.at(-1);
  const match = HEADER.exec(raw);
  const level = match ? LEVELS[match[1]] ?? "info" : err ? "error" : last?.level ?? "info";
  const marker = " … [line truncated]";
  if (raw.length > MAX_CHARS) raw = raw.slice(0, MAX_CHARS - marker.length) + marker;
  appendRow(rows, { n: (last?.n ?? 0) + 1, raw, level });
  session.chars += raw.length;
  if (rows.all.length <= MAX_LINES && session.chars <= MAX_CHARS) return;

  // Trim a batch so busy logs never shift a large array for each incoming line.
  let remove = 0;
  while (remove < rows.all.length - 1 && (rows.all.length - remove > MAX_LINES - 1000 || session.chars > MAX_CHARS * 0.9)) {
    session.chars -= rows.all[remove++].raw.length;
  }
  const first = rows.all[remove].n;
  rows.all.splice(0, remove);
  for (const level of ["warn", "error"] as const) {
    const index = rows[level].findIndex((line) => line.n >= first);
    rows[level].splice(0, index < 0 ? rows[level].length : index);
  }
}

export const gameLogs = {
  listen: (active: () => boolean) => launcher.onGameLog(({ id, line, err }) => {
    if (!active()) return;
    broadcast("game-log", { instanceId: id, line, err });
    const current = session(id);
    push(current, line, err);
    dirty.add(current);
    publish();
  }),

  reset(id: string) {
    forget(id);
    session(id);
    publish();
  },

  retain(ids: Set<string>) {
    const size = sessions.size + stopping.size;
    for (const id of sessions.keys()) if (!ids.has(id)) forget(id);
    for (const id of stopping) if (!ids.has(id)) stopping.delete(id);
    if (sessions.size + stopping.size !== size) publish();
  },

  /** Returns whether the user stopped the game. */
  exited(id: string): boolean {
    const stopped = stopping.delete(id);
    if (!watched.has(id)) forget(id);
    publish();
    return stopped;
  },

  isStopping: (id: string) => stopping.has(id),

  async stop(id: string) {
    if (stopping.has(id)) return;
    stopping.add(id);
    publish();
    try {
      await launcher.stopGame(id);
    } catch (error) {
      stopping.delete(id);
      publish();
      throw error;
    }
  },

  /** Reloads evicted history from disk, joining concurrent reads of the same session. */
  async load(id: string) {
    const current = session(id);
    if (current.rows.all.length) return;
    current.reading ??= launcher.readGameLog(id).then((text) => {
      if (sessions.get(id) !== current || current.rows.all.length || !text) return;
      for (const line of text.split("\n")) if (line) push(current, line, false);
      dirty.add(current);
      publish();
    }).finally(() => { current.reading = undefined; });
    await current.reading;
  },
};

const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));

export function useGameLog(id: string): LogRows | undefined {
  const watch = useCallback((listener: () => void) => {
    watched.set(id, (watched.get(id) ?? 0) + 1);
    const unsubscribe = subscribe(listener);
    return () => {
      unsubscribe();
      const count = watched.get(id)! - 1;
      if (count) watched.set(id, count);
      else watched.delete(id);
    };
  }, [id]);
  useSyncExternalStore(watch, () => sessions.get(id)?.rev ?? -1);
  return sessions.get(id)?.rows;
}

export function useGameStopping(id: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => id !== undefined && stopping.has(id));
}
