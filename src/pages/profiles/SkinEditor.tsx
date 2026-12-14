import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSkin } from "@/entities/skin";
import { SkinModel } from "@/features/skin-preview";
import { launcher } from "@/shared/api/launcher";
import type { Account, Skin } from "@/shared/api/models";
import { errorMessage } from "@/shared/lib/format";
import { Button, Dialog, Pill, PillGroup } from "@/shared/ui";
import s from "./profiles.module.css";

async function readSkin(file: File) {
  if (file.size > 128 * 1024) throw new Error();
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(16) !== 64 || header.getUint32(20) !== 64) throw new Error();
  // Only upload pixels. Local PNGs can contain private text and other metadata.
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  image.close();
  return canvas.toDataURL("image/png");
}

export function SkinEditor({ account, onClose }: { account: Account; onClose(): void }) {
  const qc = useQueryClient();
  const current = useSkin(account);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Skin | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = draft === undefined ? current : draft;

  async function choose(file: File) {
    setBusy(true);
    setError("");
    try {
      setDraft({ texture: await readSkin(file), slim: preview?.slim ?? false });
    } catch {
      setDraft(undefined);
      setError("Choose a valid 64×64 PNG up to 128 KiB.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy || draft === undefined) return;
    setBusy(true);
    setError("");
    try {
      await launcher.setAccountSkin(account.id, draft && { png: draft.texture.split(",")[1], slim: draft.slim });
      await qc.invalidateQueries({ queryKey: ["skin", account.id] });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Dialog open title={`Change skin for ${account.name}`} onClose={() => !busy && onClose()}
      onSubmit={save}
      actions={<>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={draft === null ? "destructive" : "primary"} disabled={draft === undefined} loading={busy}>
          {draft === null ? "Reset skin" : "Save skin"}
        </Button>
      </>}>
      <div className={s.skinEditor}>
        <SkinModel skin={preview} px={5} label="Skin preview" />
        <div className={s.form}>
          <input ref={input} hidden type="file" accept="image/png" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void choose(file);
          }} />
          <div className={s.field}>
            <Button icon="upload" disabled={busy} onClick={() => input.current?.click()}>Choose PNG</Button>
            <span className={s.fieldHint}>64×64 px · up to 128 KiB</span>
          </div>
          {preview && (
            <PillGroup label="Arm model">
              <Pill pressed={!preview.slim} disabled={busy} onClick={() => setDraft({ ...preview, slim: false })}>Classic</Pill>
              <Pill pressed={preview.slim} disabled={busy} onClick={() => setDraft({ ...preview, slim: true })}>Slim</Pill>
            </PillGroup>
          )}
          {current && <Button variant="link" disabled={busy || draft === null} onClick={() => { setError(""); setDraft(null); }}>Use default skin</Button>}
        </div>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
    </Dialog>
  );
}
