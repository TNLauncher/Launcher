import { contextActions, Button } from "@/shared/ui";
import { lazy, Suspense } from "react";
import { useSkin } from "@/entities/skin";
import { useLauncher } from "@/entities/launcher";
import { useUi } from "@/shared/routes";
import s from "./home.module.css";

// Keep the turntable out of the initial Home chunk.
const SkinModel = lazy(() => import("@/features/skin-preview").then((m) => ({ default: m.SkinModel })));

/** Who is about to play: the active account on its skin turntable. */
export function PlayerCard() {
  const account = useLauncher((st) => st.snapshot?.account);
  const loaded = useLauncher((st) => st.snapshot !== null);
  const navigate = useUi((st) => st.navigate);
  const skin = useSkin(account);

  return (
    <div className={`${s.cell} ${s.player}`} {...(loaded && contextActions("Profile actions", [
      { icon: "manage_accounts", label: "Manage profiles", onSelect: () => navigate("profiles") },
    ]))}>
      <div className={s.playerModel}>
        <Suspense fallback={null}>
          <SkinModel skin={skin} px={6} label={account ? `${account.name}'s skin` : "Default skin"} />
        </Suspense>
      </div>
      {account ? (
        <button type="button" className={s.playerName} onClick={() => navigate("profiles")} title="Manage accounts">
          <strong>{account.name}</strong>
          <span>{account.providerName}</span>
        </button>
      ) : (
        loaded && (
          <div className={s.playerName}>
            <strong>Not signed in</strong>
            <Button size="sm" icon="login" onClick={() => navigate("profiles")}>Sign in</Button>
          </div>
        )
      )}
    </div>
  );
}
