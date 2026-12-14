import { usePlugins } from "@/entities/plugin";
import { useLauncher } from "@/entities/launcher";
import { useUi, type Route, type View } from "@/shared/routes";
import { arrange, PINNED_VIEWS, useLayout } from "./layout";

const NAV: { view: View; icon: string; label: string }[] = [
  { view: "home", icon: "sports_esports", label: "Home" },
  { view: "profiles", icon: "badge", label: "Profiles" },
  { view: "customization", icon: "checkroom", label: "Customization" },
  { view: "instances", icon: "layers", label: "Instances" },
  { view: "modpacks", icon: "inventory_2", label: "Modpacks" },
  { view: "plugins", icon: "extension", label: "Plugins" },
  { view: "settings", icon: "tune", label: "Settings" },
];

/** Every sidebar section, plugin pages included, in the user's order; hidden ones too (Settings lists them). */
export function useNavItems(): typeof NAV {
  const order = useLayout().sidebar.order;
  const pages: typeof NAV = (usePlugins().data ?? [])
    .filter((p) => p.enabled)
    .flatMap((p) => p.pages.map((pg) => ({ view: `plugin:${p.id}:${pg.id}` as View, icon: pg.icon, label: pg.title })));
  // By default plugin pages sit above Plugins and Settings, which stay last.
  return arrange([...NAV.slice(0, -2), ...pages, ...NAV.slice(-2)], order);
}

/** The sections the sidebar shows. */
export function useNav(): typeof NAV {
  const hidden = useLayout().sidebar.hidden;
  return useNavItems().filter((n) => PINNED_VIEWS.includes(n.view) || !hidden.includes(n.view));
}

/** Names a screen: its section, and its detail page (or nested sub-detail) if one is open. */
export function useRouteLabel(): (r: Route) => { section: string; detail?: string; subdetail?: string } {
  const nav = useNavItems(); // Hidden sections still open from links (an instance from Home), and keep their names.
  const instances = useLauncher((st) => st.snapshot?.instances);
  return (r) => {
    const instName = r.instance ? (instances?.find((i) => i.id === r.instance)?.name ?? "Instance") : undefined;
    if (r.content && instName) {
      return {
        section: nav.find((n) => n.view === r.view)?.label ?? "Page",
        detail: instName,
        subdetail: r.content.project.title,
      };
    }
    return {
      section: nav.find((n) => n.view === r.view)?.label ?? "Page",
      detail: r.content?.project.title ?? r.pack?.hit.title ?? instName,
    };
  };
}

/** What a detail page's back button returns to. */
export function useBackLabel(): string {
  const route = useUi((st) => st.route);
  const previous = useUi((st) => st.previous);
  const label = useRouteLabel()(previous ?? route);
  return previous ? (label.subdetail ?? label.detail ?? label.section) : (label.detail ?? label.section);
}
