import { contextActions, View, Banner, Button, ConfirmDialog, Dot, Icon, IconButton, Input, Menu, Pill, PillGroup, Skeleton, toast } from "@/shared/ui";
import { copyText, writeClipboard } from "@/shared/lib/clipboard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
  return [copied, (text) => void writeClipboard(text).then(() => setCopied(true), () => toast("Could not copy to clipboard", "critical"))];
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
  const provider = usePlugins().data?.find((p) => p.id === account?.provider && p.enabled)?.account;
  const skin = useSkin(account);
  const name = account?.name ?? "No profile";
  const px = useModelScale();
  const [turned, setTurned] = useState(false);
  return (
    <section className={s.stage} aria-label="Active profile">
      {provider?.wardrobe ? <Button className={s.changeSkin} icon="checkroom" onClick={() => useUi.getState().navigate("customization")}>Customize</Button>
        : account && provider?.skinUpload && <Button className={s.changeSkin} icon="checkroom" onClick={() => onSkin(account)}>Change skin</Button>}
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
    ...(selected && plugin?.account?.wardrobe ? [{ icon: "checkroom", label: "Customize", onSelect: () => useUi.getState().navigate("customization") }]
      : plugin?.account?.skinUpload ? [{ icon: "checkroom", label: "Change skin…", onSelect: () => p.onSkin(account) }] : []),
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
          <PluginSignIn plugin={plugin} account={account} onSignedIn={() => p.onEdited().then(() => setEditing(false))} onCancel={() => setEditing(false)} />
        </div>
      )}
    </li>
  );
}

/** Every way to sign in, right under the list: Microsoft starts on one click, a provider plugin opens its form in place. */
function AddProfile({ onSignedIn }: { onSignedIn(): Promise<unknown> }) {
  const providers = (usePlugins().data ?? []).filter((p) => p.enabled && p.account);
  const [open, setOpen] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  return (
    <section className={s.add} aria-labelledby="add-profile">
      <h2 id="add-profile" className={s.addTitle}>Add a profile</h2>
      <ul className={s.list}>
        <MicrosoftSignIn onSignedIn={onSignedIn} />
        {providers.map((p) => (
          <ProviderRow
            key={p.id}
            name={p.name}
            hint={p.id === "tnaccount" ? "Sign in or create an account to share skins." : p.description}
            icon="expand_more"
            open={open === p.id}
            disabled={submitting}
            onClick={() => setOpen(open === p.id ? null : p.id)}
          >
            {open === p.id && (
              <PluginSignIn plugin={p} onBusy={setSubmitting}
                onSignedIn={() => onSignedIn().then(() => setOpen(null))} />
            )}
          </ProviderRow>
        ))}
      </ul>
    </section>
  );
}

/** One sign-in method; `open` marks a row that discloses a form, rather than one that acts directly. */
function ProviderRow(p: { name: string; hint: string; icon: string; busy?: boolean; disabled?: boolean; open?: boolean; onClick(): void; children?: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const expanded = Boolean(p.children);
  useLayoutEffect(() => {
    if (expanded) trigger.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }, [expanded]);
  return (
    <li className={s.provider} onKeyDown={(e) => {
      if (p.open && !p.disabled && e.key === "Escape" && !e.nativeEvent.isComposing) {
        p.onClick();
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} type="button" className={cx(s.providerHead, "sheen")} aria-expanded={p.open} disabled={p.busy || p.disabled} onClick={p.onClick}>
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
    try {
      await launcher.microsoftLogin((code) => setMs({ code }));
      await onSignedIn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setMs(null);
    }
  }

  const code = ms?.code;
  return (
    <ProviderRow
      name="Microsoft"
      hint={ms ? (code ? "Continue in your browser." : "Opening your browser…") : "Minecraft: Java Edition, online servers and Realms."}
      icon="arrow_forward"
      busy={!!ms}
      onClick={signIn}
    >
      {code ? (
        <div className={s.code} role="status">
          <span>Enter this code on the Microsoft sign-in page.</span>
          <div className={s.codeRow}>
            <strong className={cx("mono", "selectable")}>{code.userCode}</strong>
            <IconButton
              icon={copied ? "check" : "content_copy"}
              label={copied ? "Copied" : "Copy code"}
              onClick={() => copy(code.userCode)}
            />
          </div>
          <Button variant="link" icon="open_in_new" className={s.codeLink} onClick={() => {
            setError("");
            void openUrl(code.verificationUri).catch((e) => setError(errorMessage(e)));
          }}>
            {code.verificationUri.replace(/^https?:\/\//, "")}
          </Button>
          {error && <p className={s.error} role="alert">{error}</p>}
        </div>
      ) : error && <p className={s.error} role="alert">{error}</p>}
    </ProviderRow>
  );
}

function AccountField(p: {
  label: string; value: string; onChange(value: string): void; disabled: boolean;
  secret?: boolean; autoComplete?: string; autoFocus?: boolean; hint?: string; error?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className={s.field}>
      <label htmlFor={id}>{p.label}</label>
      <div className={s.control}>
        <Input
          id={id}
          type={p.secret && !shown ? "password" : "text"}
          data-secret={p.secret || undefined}
          disabled={p.disabled}
          autoFocus={p.autoFocus}
          spellCheck={false}
          autoComplete={p.autoComplete ?? "off"}
          aria-invalid={!!p.error}
          aria-describedby={p.error || p.hint ? id + "-help" : undefined}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
        />
        {p.secret && (
          <IconButton
            icon={shown ? "visibility_off" : "visibility"}
            label={`${shown ? "Hide" : "Show"} ${p.label.toLowerCase()}`}
            disabled={p.disabled}
            onClick={() => setShown(!shown)}
          />
        )}
      </div>
      {p.error ? <span id={id + "-help"} className={s.error} role="alert">{p.error}</span>
        : p.hint && <span id={id + "-help"} className={s.fieldHint}>{p.hint}</span>}
    </div>
  );
}

/** Existing profiles sign in again in place, without a registration option. */
function PluginSignIn({ plugin, account, onSignedIn, onCancel, onBusy }: {
  plugin: PluginEntry; account?: Account; onSignedIn(): Promise<unknown>; onCancel?(): void; onBusy?(busy: boolean): void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const tn = plugin.id === "tnaccount";
  const playerName = tn || plugin.id === "offline";
  const [fields, setFields] = useState<Record<string, string>>(account && playerName ? { username: account.name } : {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string }>();
  const [create, setCreate] = useState(false);
  const [confirm, setConfirm] = useState("");
  const spec = plugin.account!;
  const secret = spec.fields.find((f) => f.type === "secret");
  const passwordMode = create ? "new-password" : "current-password";

  useLayoutEffect(() => {
    const node = form.current!;
    if (error?.field) node.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
    node.scrollIntoView({ block: "nearest" });
    const resize = () => {
      if (node.contains(document.activeElement)) node.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [create, error]);

  function mode(register: boolean) {
    if (register === create) return;
    setCreate(register);
    setError(undefined);
    setConfirm("");
    setFields((values) => {
      const next = { ...values };
      for (const f of spec.fields) if (f.type === "secret") delete next[f.key];
      return next;
    });
  }

  async function submit() {
    if (busy) return;
    if (playerName && !/^[A-Za-z0-9_]{3,16}$/.test(fields.username?.trim() ?? "")) {
      return setError({ field: "username", message: "Use 3–16 letters (A–Z), numbers or underscores." });
    }
    if (tn && !fields.password) return setError({ field: "password", message: "Enter your password." });
    if (tn && create && [...fields.password].length < 12) {
      return setError({ field: "password", message: "Use at least 12 characters." });
    }
    if (create && secret && confirm !== (fields[secret.key] ?? "")) {
      return setError({ field: "$confirm", message: "Passwords do not match." });
    }
    setError(undefined);
    setBusy(true);
    onBusy?.(true);
    try {
      await launcher.pluginLogin(plugin.id, fields, account?.id, create);
      setFields({});
      setConfirm("");
      await onSignedIn();
    } catch (e) {
      const message = errorMessage(e).replace(/^Plugin error: [\w-]+\.login: /, "");
      setError({ message, field: tn && message === "That player name is taken" ? "username" : undefined });
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  return (
    <form ref={form} className={s.signIn} aria-busy={busy}
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      onKeyDown={(e) => { if (!busy && e.key === "Escape") onCancel?.(); }}>
      {!account && spec.registration && (
        <PillGroup className={s.mode} label="Account action">
          <Pill pressed={!create} disabled={busy} onClick={() => mode(false)}>Sign in</Pill>
          <Pill pressed={create} disabled={busy} onClick={() => mode(true)}>Create account</Pill>
        </PillGroup>
      )}
      {spec.fields.map((f, i) => (
        <AccountField
          key={f.type === "secret" ? `${f.key}:${create}` : f.key}
          label={f.label}
          secret={f.type === "secret"}
          disabled={busy}
          autoFocus={account && tn ? f.key === "password" : i === 0}
          autoComplete={tn ? (f.type === "secret" ? passwordMode : "username") : "off"}
          hint={tn && !create ? undefined : f.hint}
          error={error?.field === f.key ? error.message : undefined}
          value={fields[f.key] ?? ""}
          onChange={(value) => {
            setFields({ ...fields, [f.key]: value });
            if (!error?.field || error.field === f.key || (error.field === "$confirm" && f === secret)) setError(undefined);
          }}
        />
      ))}
      {create && secret && (
        <AccountField label="Confirm password" secret autoComplete="new-password" disabled={busy}
          value={confirm} error={error?.field === "$confirm" ? error.message : undefined}
          onChange={(value) => {
            setConfirm(value);
            if (error?.field === "$confirm") setError(undefined);
          }}
        />
      )}
      {plugin.permissions.jvm && (
        <div className={s.notice}><Icon name="info" size={16} />Loads a Java agent into the game.</div>
      )}
      {error && !error.field && <p className={s.error} role="alert">{error.message}</p>}
      <div className={s.formActions}>
        {account && <Button size="lg" disabled={busy} onClick={onCancel}>Cancel</Button>}
        <Button type="submit" variant="primary" size="lg" loading={busy}>
          {account ? "Save" : create ? "Create account" : secret ? "Sign in" : "Add profile"}
        </Button>
      </div>
    </form>
  );
}
