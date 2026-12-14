import { contextActions, View, Banner, Button, ConfirmDialog, Dot, Icon, IconButton, Input, Menu, Pill, PillGroup, Skeleton } from "@/shared/ui";
import { copyText, writeClipboard } from "@/shared/lib/clipboard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { launcher } from "@/shared/api/launcher";
import { type PluginEntry } from "@/shared/api/sources";
import { usePlugins } from "@/entities/plugin";
import { cx } from "@/shared/lib/cx";
import { errorMessage } from "@/shared/lib/format";
import { useLauncher } from "@/entities/launcher";
import { useUi } from "@/shared/routes";
import type { Account, DeviceCode } from "@/shared/api/models";
import { SkinHead, useSkin } from "@/entities/skin";
import { SkinModel } from "@/features/skin-preview";
import { SkinEditor } from "./SkinEditor";
import s from "./profiles.module.css";

/** Player accounts: the one launches use on a turntable, every signed-in one to switch to, and sign-in. */
export function ProfilesView() {
  const loaded = useLauncher((st) => st.snapshot !== null);
  const active = useLauncher((st) => st.snapshot?.account ?? null);
  const refresh = useLauncher((st) => st.refresh);
  const play = useUi((st) => st.route.play);
  const target = useLauncher((st) => play && st.snapshot?.instances.find((i) => i.id === play.id));
  const blocked = useLauncher((st) => !!st.busyId || (!!target && st.isRunning(target.id)));
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: launcher.listAccounts });
  const [error, setError] = useState("");
  const [editingSkin, setEditingSkin] = useState<Account | null>(null);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [spinning, setSpinning] = useState(false);

  // A new sign-in may bring a new skin for the same player.
  const done = () =>
    Promise.all([refresh(), qc.invalidateQueries({ queryKey: ["accounts"] }), qc.invalidateQueries({ queryKey: ["skin"] })]).then(() => setError(""));
  const act = (p: Promise<unknown>) => p.then(done, (e) => setError(errorMessage(e)));
  const refreshSkins = () => {
    if (spinning) return;
    setSpinning(true);
    void qc.invalidateQueries({ queryKey: ["skin"] }).finally(() => setSpinning(false));
  };

  if (!loaded) return <View />;

  return (
    <View className={s.view}>
      <Stage account={active} onSkin={setEditingSkin} />
      {editingSkin && <SkinEditor account={editingSkin} onClose={() => setEditingSkin(null)} />}

      <div className={s.side}>
        <div className={s.sideHead}>
          <h1>Profiles</h1>
          <IconButton
            icon="refresh"
            label="Refresh skins"
            disabled={!accounts.data?.length || spinning}
            aria-busy={spinning}
            className={cx(spinning && s.spinning)}
            onClick={refreshSkins}
          />
        </div>

        {target && (
          <div className={s.resume} role="status">
            <span>{active ? "Ready to play" : "Sign in to play"} <strong>{target.name}</strong>{play?.world && ` · ${play.world}`}</span>
            {active && <Button variant="primary" icon="play_arrow" disabled={blocked} onClick={() => {
              useUi.getState().navigate("home");
              void useLauncher.getState().launch(target.id, play?.world);
            }}>Play</Button>}
          </div>
        )}
        {accounts.isError && <Banner message={`Could not load profiles: ${errorMessage(accounts.error)}`} onRetry={() => accounts.refetch()} />}
        {accounts.isPending ? (
          <ul className={s.list} aria-label="Profiles">
            {[0, 1].map((i) => <li key={i}><Skeleton height={56} /></li>)}
          </ul>
        ) : accounts.data?.length ? (
          <ul className={s.list} aria-label="Profiles">
            {accounts.data.map((a) => (
              <ProfileRow key={a.id} account={a} selected={a.selected} onSkin={setEditingSkin} onUse={() => act(launcher.selectAccount(a.id))} onRemove={() => setRemoving(a)} onEdited={done} />
            ))}
          </ul>
        ) : accounts.isSuccess && !target ? (
          <p className="subtle">No profiles yet. Sign in below to launch the game.</p>
        ) : null}
        {error && <Banner message={error} onDismiss={() => setError("")} />}

        <AddProfile onSignedIn={done} />
      </div>

      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name}?`}
        confirmLabel="Remove"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          act(launcher.removeAccount(removing!.id));
          setRemoving(null);
        }}
      >
        The launcher forgets this {removing?.providerName} sign-in. Your worlds and instances stay; sign in again to play with it.
      </ConfirmDialog>
    </View>
  );
}

/** Copies text; `copied` flips back after a moment. */
function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return [copied, (text) => void writeClipboard(text).then(() => setCopied(true), () => {})];
}

/** Skin pixel size: whole screen pixels per texel keep the edges crisp; the model takes about half the stage. */
const modelScale = () =>
  window.innerWidth <= 1000 ? 8 : Math.max(8, Math.min(13, Math.floor((window.innerHeight - 40) / 64)));

function useModelScale() {
  const [px, setPx] = useState(modelScale);
  useEffect(() => {
    const onResize = () => setPx(modelScale());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return px;
}

/** The active profile on a turntable. */
function Stage({ account, onSkin }: { account: Account | null; onSkin(account: Account): void }) {
  const canUpload = usePlugins().data?.some((p) => p.id === account?.provider && p.enabled && p.account?.skinUpload);
  const skin = useSkin(account);
  const name = account?.name ?? "No profile";
  const px = useModelScale();
  const [turned, setTurned] = useState(false);
  return (
    <section className={s.stage} aria-label="Active profile">
      {account && canUpload && <Button className={s.changeSkin} icon="checkroom" onClick={() => onSkin(account)}>Change skin</Button>}
      <div className={s.turntable}>
        <SkinModel skin={skin} px={px} label={account ? `${account.name}'s skin` : "Default skin"} onTurn={() => setTurned(true)} />
        <div className={s.floor} />
      </div>
      <span className={s.hint} data-gone={turned || undefined} aria-hidden>Drag to turn · double-click to reset</span>

      <div className={s.identity}>
        <h2 className={cx(s.name, "selectable")}>{name}</h2>
        <div className={s.status}>
          <Dot tone={account ? "green" : "neutral"} />
          {account ? `Signed in with ${account.providerName} · used for every launch` : "Not signed in · add a profile to play"}
        </div>
        {account && <Uuid uuid={account.uuid} />}
      </div>
    </section>
  );
}

const formatUuid = (uuid: string) => uuid.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

function Uuid({ uuid }: { uuid: string }) {
  const [copied, copy] = useCopy();
  const dashed = formatUuid(uuid);
  return (
    <div className={s.uuid}>
      <span className={cx("mono", "selectable")}>{dashed}</span>
      <IconButton
        icon={copied ? "check" : "content_copy"}
        label={copied ? "Copied" : "Copy UUID"}
        onClick={() => copy(dashed)}
      />
    </div>
  );
}

function ProfileRow(p: { account: Account; selected: boolean; onSkin(account: Account): void; onUse(): void; onRemove(): void; onEdited(): Promise<unknown> }) {
  const { account, selected } = p;
  const skin = useSkin(account);
  // Plugin accounts edit through their provider's own sign-in form; Microsoft names live with Microsoft.
  const plugin = usePlugins().data?.find((x) => x.id === account.provider && x.enabled && x.account);
  const [editing, setEditing] = useState(false);
  const management = [
    ...(plugin?.account?.skinUpload ? [{ icon: "checkroom", label: "Change skin…", onSelect: () => p.onSkin(account) }] : []),
    ...(plugin ? [{ icon: "edit", label: "Edit", onSelect: () => setEditing(true) }] : []),
    { icon: "delete", label: "Remove…", danger: true, divide: true, onSelect: p.onRemove },
  ];
  return (
    <li>
      <div className={s.row} {...contextActions(`${account.name} actions`, [
        ...(!selected ? [{ icon: "check", label: "Use profile", onSelect: p.onUse }] : []),
        ...(account.uuid ? [{ icon: "content_copy", label: "Copy UUID", onSelect: () => copyText(formatUuid(account.uuid)) }] : []),
        ...management,
      ])}>
        <button type="button" className={cx(s.pick, "sheen")} aria-pressed={selected} onClick={selected ? undefined : p.onUse}>
          <SkinHead skin={skin} name={account.name} size={36} />
          <span className={s.rowText}>
            <span className={s.rowName}>{account.name}</span>
            <span className={s.rowSub}>{account.providerName}</span>
          </span>
          {selected ? (
            <span className={s.current}><Icon name="check_circle" fill />Active</span>
          ) : (
            <span className={s.use}>Use</span>
          )}
        </button>
        <div className={s.rowMenu}>
          <Menu
            label={`${account.name} actions`}
            items={management}
          />
        </div>
      </div>
      {editing && plugin && (
        <div className={s.edit}>
          <PluginSignIn plugin={plugin} account={account.id} onSignedIn={() => p.onEdited().then(() => setEditing(false))} onCancel={() => setEditing(false)} />
        </div>
      )}
    </li>
  );
}

/** Every way to sign in, right under the list: Microsoft starts on one click, a provider plugin opens its form in place. */
function AddProfile({ onSignedIn }: { onSignedIn(): Promise<unknown> }) {
  const providers = (usePlugins().data ?? []).filter((p) => p.enabled && p.account);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className={s.add} aria-labelledby="add-profile">
      <h2 id="add-profile" className={s.addTitle}>Add a profile</h2>
      <ul className={s.list}>
        <MicrosoftSignIn onSignedIn={onSignedIn} />
        {providers.map((p) => (
          <ProviderRow
            key={p.id}
            name={p.name}
            hint={p.permissions.jvm ? `${p.description} Loads a Java agent into the game.` : p.description}
            icon="expand_more"
            open={open === p.id}
            onClick={() => setOpen(open === p.id ? null : p.id)}
          >
            {open === p.id && <PluginSignIn plugin={p} onSignedIn={() => onSignedIn().then(() => setOpen(null))} />}
          </ProviderRow>
        ))}
      </ul>
    </section>
  );
}

/** One sign-in method; `open` marks a row that discloses a form, rather than one that acts directly. */
function ProviderRow(p: { name: string; hint: string; icon: string; busy?: boolean; open?: boolean; onClick(): void; children?: ReactNode }) {
  return (
    <li className={s.provider}>
      <button type="button" className={cx(s.providerHead, "sheen")} aria-expanded={p.open} disabled={p.busy} onClick={p.onClick}>
        <span className={s.rowText}>
          <span className={s.rowName}>{p.name}</span>
          <span className={s.rowSub}>{p.hint}</span>
        </span>
        <Icon name={p.busy ? "progress_activity" : p.icon} spin={p.busy} />
      </button>
      {p.children && <div className={s.providerBody}>{p.children}</div>}
    </li>
  );
}

function MicrosoftSignIn({ onSignedIn }: { onSignedIn(): Promise<unknown> }) {
  const [ms, setMs] = useState<{ code?: DeviceCode } | null>(null);
  const [error, setError] = useState("");
  const [copied, copy] = useCopy();

  async function signIn() {
    setMs({});
    setError("");
    await launcher.microsoftLogin((code) => setMs({ code })).then(onSignedIn, (e) => setError(errorMessage(e)));
    setMs(null);
  }

  return (
    <ProviderRow
      name="Microsoft"
      hint={ms?.code ? "Waiting for you to finish in the browser…" : "Your licensed Minecraft: Java Edition, for online servers and Realms."}
      icon="arrow_forward"
      busy={!!ms}
      onClick={signIn}
    >
      {ms?.code && (
        <div className={s.code} role="status">
          <span className="subtle">Enter this code on the Microsoft page that opened in your browser. Didn’t open? Use the link below.</span>
          <div className={s.codeRow}>
            <strong className={cx("mono", "selectable")}>{ms.code.userCode}</strong>
            <IconButton
              icon={copied ? "check" : "content_copy"}
              label={copied ? "Copied" : "Copy code"}
              onClick={() => copy(ms.code!.userCode)}
            />
          </div>
          <Button variant="link" className={s.codeLink} onClick={() => openUrl(ms.code!.verificationUri)}>
            {ms.code.verificationUri.replace(/^https?:\/\//, "")}
          </Button>
        </div>
      )}
      {error && <p className={s.error} role="alert">{error}</p>}
    </ProviderRow>
  );
}

/** The sign-in form an account provider plugin declares; with `account`, it signs that account in again in place. */
function PluginSignIn({ plugin, account, onSignedIn, onCancel }: { plugin: PluginEntry; account?: string; onSignedIn(): Promise<unknown>; onCancel?(): void }) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [create, setCreate] = useState(false);
  const [confirm, setConfirm] = useState("");
  const secret = plugin.account!.fields.find((f) => f.type === "secret");
  const mode = (register: boolean) => {
    if (register === create) return;
    setCreate(register);
    setError("");
    setConfirm("");
    if (secret) setFields((v) => ({ ...v, [secret.key]: "" }));
  };
  const submit = () => {
    if (busy) return;
    if (create && secret && confirm !== (fields[secret.key] ?? "")) return setError("Passwords do not match");
    setBusy(true);
    launcher
      .pluginLogin(plugin.id, fields, account, create)
      .then(() => (setFields({}), setConfirm(""), setError(""), onSignedIn()), (e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <form className={s.form} onSubmit={(e) => (e.preventDefault(), submit())} onKeyDown={(e) => e.key === "Escape" && onCancel?.()}>
      {!account && plugin.account?.registration && (
        <PillGroup label="Account action">
          <Pill pressed={!create} disabled={busy} onClick={() => mode(false)}>Sign in</Pill>
          <Pill pressed={create} disabled={busy} onClick={() => mode(true)}>Create account</Pill>
        </PillGroup>
      )}
      {plugin.account!.fields.map((f, i) => (
        <label key={f.key} className={s.field}>
          <span>{f.label}</span>
          <Input
            type={f.type === "secret" ? "password" : "text"}
            disabled={busy}
            autoFocus={i === 0}
            spellCheck={false}
            autoComplete="off"
            value={fields[f.key] ?? ""}
            onChange={(e) => setFields((v) => ({ ...v, [f.key]: e.target.value }))}
          />
          {f.hint && <span className={s.fieldHint}>{f.hint}</span>}
        </label>
      ))}
      {create && secret && (
        <label className={s.field}>
          <span>Confirm password</span>
          <Input type="password" autoComplete="new-password" disabled={busy} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
      )}
      {error && <p className={s.error} role="alert">{error}</p>}
      {onCancel ? (
        <div className={s.formActions}>
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>Save</Button>
        </div>
      ) : (
        <Button type="submit" variant="primary" loading={busy}>{create ? `Create ${plugin.name} account` : `Sign in with ${plugin.name}`}</Button>
      )}
    </form>
  );
}
