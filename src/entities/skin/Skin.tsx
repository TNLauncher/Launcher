import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type CSSProperties } from "react";
import { launcher } from "@/shared/api/launcher";
import { cx } from "@/shared/lib/cx";
import type { Account, Skin } from "@/shared/api/models";
import { acquireSheet, cachedSheet } from "./texture";
import s from "./skin.module.css";

/** The account's skin; null when there is no account or it has no skin (or failed to load), undefined while loading. */
export function useSkin(account: Account | null | undefined): Skin | null | undefined {
  const q = useQuery({
    queryKey: ["skin", account?.id],
    queryFn: () => launcher.accountSkin(account!.id),
    enabled: !!account,
    staleTime: Infinity,
  });
  if (!account) return null;
  return q.isPending ? undefined : q.data ?? null;
}

/** The normalized sheet: undefined while the skin or its sheet is on the way, null when there is none to show. */
export function useSheet(skin: Skin | null | undefined): string | null | undefined {
  const texture = skin?.texture;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!texture) return;
    const sheet = acquireSheet(texture);
    let live = true;
    if (cachedSheet(texture) === undefined) void sheet.result.then(() => { if (live) refresh((count) => count + 1); });
    return () => {
      live = false;
      sheet.release();
    };
  }, [texture]);
  if (skin === undefined) return undefined;
  if (!texture) return null;
  return cachedSheet(texture);
}

/** The face and hat layer, flat; the first letter of the name when there is no skin. */
export function SkinHead({ skin, name, size, className }: { skin: Skin | null | undefined; name: string; size: number; className?: string }) {
  const sheet = useSheet(skin);
  const k = size / 8;
  const layer = (u: number): CSSProperties => ({ backgroundImage: `url("${sheet}")`, backgroundSize: `${64 * k}px auto`, backgroundPosition: `${-u * k}px ${-8 * k}px` });
  return (
    <span className={cx(s.avatar, className)} style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden>
      {sheet ? (
        <>
          <span style={layer(8)} />
          <span className={s.hat} style={layer(40)} />
        </>
      ) : (
        sheet === null && (name[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}
