export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact" }).format(n);

export const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];

export const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });

/** "3 days ago" for an ISO date. */
export function ago(iso: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const [unit, size] = STEPS.find(([, n]) => Math.abs(s) >= n) ?? ["minute", 60];
  return rtf.format(Math.round(s / size), unit);
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
