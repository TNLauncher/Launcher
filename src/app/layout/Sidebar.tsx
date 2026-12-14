import logo from "@/shared/assets/logo.png";
import { Icon } from "@/shared/ui";
import { SkinHead, useSkin } from "@/entities/skin";
import { useNav } from "@/features/navigation";
import { useLauncherUpdate, usePluginUpdateCount } from "@/features/check-updates";
import { useLauncher } from "@/entities/launcher";
import { useUi, type View } from "@/shared/routes";
import { preloadView } from "../views";
import s from "./Sidebar.module.css";

export function Sidebar() {
  const view = useUi((st) => st.route.view);
  const navigate = useUi((st) => st.navigate);
  const account = useLauncher((st) => st.snapshot?.account);
  const name = account?.name ?? "?";
  const skin = useSkin(account);
  const nav = useNav();
  const active = nav.findIndex((n) => n.view === view);
  const pluginUpdates = usePluginUpdateCount();
  const launcherUpdate = useLauncherUpdate();
  const badge: Partial<Record<View, string>> = {
    ...(pluginUpdates > 0 && { plugins: `${pluginUpdates} ${pluginUpdates === 1 ? "update" : "updates"}` }),
    ...(launcherUpdate && { settings: "Launcher update" }),
  };

  return (
    <aside className={s.sidebar}>
      <div>
        <img className={s.logo} src={logo} alt="TNLauncher" />
        <nav>
          {/* One shared highlight that travels between items, so the eye follows the move. */}
          <span className={s.indicator} hidden={active < 0} style={{ top: `calc(${active} * var(--nav-step))` }} />
          {nav.map((n) => (
            <button key={n.view} className={s.navBtn} aria-current={view === n.view ? "page" : undefined} onClick={() => navigate(n.view)}
              onPointerEnter={() => preloadView(n.view)} onFocus={() => preloadView(n.view)}>
              <Icon name={n.icon} fill={view === n.view} />
              {badge[n.view] && view !== n.view && <span className={s.dot} aria-hidden />}
              <span className={s.tip}>{n.label}{badge[n.view] && ` · ${badge[n.view]}`}</span>
            </button>
          ))}
        </nav>
      </div>
      <button className={s.avatar} onClick={() => navigate("profiles")} onPointerEnter={() => preloadView("profiles")} aria-label="Profiles">
        <SkinHead skin={skin} name={name} size={32} className={s.head} />
        <span className={`${s.tip} mono`}>{account ? `${account.name} · ${account.providerName}` : "Not signed in"}</span>
      </button>
    </aside>
  );
}
