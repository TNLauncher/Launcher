import { View, Banner, EmptyState, Loading } from "@/shared/ui";
import { usePlugins, PluginFrame } from "@/entities/plugin";
import { errorMessage } from "@/shared/lib/format";
import { pluginBase } from "@/shared/api/pluginBridge";
import s from "./plugins.module.css";

/** A sidebar page contributed by a plugin: its HTML in a sandboxed frame. */
export function PluginPage({ plugin, page }: { plugin: string; page: string }) {
  const plugins = usePlugins();
  const p = plugins.data?.find((x) => x.id === plugin && x.enabled);
  const spec = p?.pages.find((x) => x.id === page);
  if (plugins.isPending) return <View><Loading>Loading plugin page…</Loading></View>;
  if (plugins.isError) return <View><Banner message={`Could not load plugins: ${errorMessage(plugins.error)}`} onRetry={() => plugins.refetch()} /></View>;
  if (!p || !spec) return <View><EmptyState icon="extension_off">This plugin page is not available.</EmptyState></View>;
  return (
    <View className={s.page}>
      <PluginFrame key={`${plugin}/${page}`} plugin={plugin} instances={p.permissions.instances} src={`${pluginBase}${plugin}/${spec.entry}`} title={spec.title} className={s.frame} />
    </View>
  );
}
