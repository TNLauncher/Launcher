import { Button, Icon, SectionHead } from "@/components/ui";
import { useChanged } from "@/hooks/useChanged";
import { cx } from "@/lib/cx";
import { loaderIcon, loaderName } from "@/lib/format";
import { useLauncher, useRecentInstances, useSelectedInstance } from "@/store/LauncherContext";
import { useUi } from "@/store/UiContext";
import { instanceContext } from "@/features/instances/instanceActions";
import s from "./home.module.css";

export function InstanceTiles() {
  const selected = useSelectedInstance();
  const select = useLauncher((st) => st.select);
  const openNewInstance = useUi((st) => st.openNewInstance);
  const navigate = useUi((st) => st.navigate);
  const recent = useRecentInstances();
  const picked = useChanged(selected?.id);

  return (
    <div className={s.section}>
      <SectionHead
        title="Instances"
        action={recent.length > 0 && (
          <Button variant="link" onClick={() => navigate("instances")}>
            {recent.length > 3 ? `All ${recent.length} instances` : "Manage"}
          </Button>
        )}
      />
      <div className={cx(s.tiles, picked && s.picked)}>
        {recent.slice(0, 3).map((i) => (
          <button key={i.id} className={cx(s.tile, "sheen")} aria-pressed={i.id === selected?.id} onClick={() => select(i.id)}
            {...instanceContext(i, i.id === selected?.id ? [] : [{ icon: "check", label: "Select instance", divide: true, onSelect: () => select(i.id) }])}>
            <span className={s.tileIcon}>{i.icon ? <img src={i.icon} alt="" /> : <Icon name={loaderIcon(i)} />}</span>
            <span className={s.tileText}>
              <span className={s.tileName}>{i.name}</span>
              <span className={s.tileSub}>{i.version} · {loaderName(i)}</span>
            </span>
          </button>
        ))}
        <button className={cx(s.tile, s.add, "sheen")} onClick={openNewInstance}>
          <span className={s.tileIcon}><Icon name="add" /></span>
          <span className={s.tileText}>
            <span className={s.tileName}>Add instance</span>
            <span className={s.tileSub}>Vanilla or modded</span>
          </span>
        </button>
      </div>
    </div>
  );
}
