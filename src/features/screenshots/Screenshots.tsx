import { contextActions } from "@/components/ui/ContextMenu";
import { copyText } from "@/lib/clipboard";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { launcher } from "@/api/launcher";
import { useBlobUrl } from "@/hooks/useBlobUrl";
import { useInView } from "@/hooks/useInView";
import { Banner, ConfirmDialog, Dialog, EmptyState, IconButton, Skeleton } from "@/components/ui";
import { errorMessage, megabytes } from "@/lib/format";
import type { Screenshot } from "@/types";
import s from "./screenshots.module.css";

const taken = (sh: Screenshot) => new Date(sh.taken * 1000).toLocaleString();

/** The instance's `screenshots/` folder: a grid, and a viewer that steps through it. */
export function Screenshots({ instanceId }: { instanceId: string }) {
  const shots = useQuery({ queryKey: ["screenshots", instanceId], queryFn: () => launcher.listScreenshots(instanceId) });
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = shots.data ?? [];
  const index = list.findIndex((sh) => sh.file === open);
  const current = list[index];
  const step = (by: number) => {
    if (list.length) setOpen(list[(index + by + list.length) % list.length].file);
  };

  const openFolder = () => launcher.openInstanceDir(instanceId, "screenshots").catch((e) => setError(errorMessage(e)));
  const fileActions = (file: string) => [
    { icon: "content_copy", label: "Copy file name", onSelect: () => copyText(file) },
    { icon: "folder_open", label: "Open screenshots folder", onSelect: openFolder },
    { icon: "delete", label: "Delete…", danger: true, divide: true, onSelect: () => setRemoving(file) },
  ];

  const viewerActions = current && contextActions(`${current.file} actions`, [
    { icon: "chevron_left", label: "Previous", disabled: list.length < 2, onSelect: () => step(-1) },
    { icon: "chevron_right", label: "Next", disabled: list.length < 2, onSelect: () => step(1) },
    ...fileActions(current.file),
  ]);

  const remove = (file: string) =>
    launcher
      .deleteScreenshot(instanceId, file)
      .then(() => {
        setError("");
        // Show the next one instead of closing; close when it was the last.
        setOpen((shown) => {
          if (shown !== file) return shown;
          return list.length > 1 ? list[(index + 1) % list.length].file : null;
        });
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => shots.refetch());

  return (
    <section className={s.pane} aria-label="Screenshots">
      <div className={s.head}>
        <h3>Screenshots</h3>
        {shots.data && <span className="mono">{list.length}</span>}
        <IconButton icon="folder_open" label="Open screenshots folder" className={s.folder} onClick={openFolder} />
      </div>
      {(error || shots.error) && <Banner message={error || errorMessage(shots.error)} onDismiss={() => setError("")} />}

      {!shots.data ? (
        <div className={s.grid}>
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className={s.thumb} />)}
        </div>
      ) : !list.length ? (
        <EmptyState icon="photo_camera">No screenshots yet. Press F2 in game to take one.</EmptyState>
      ) : (
        <div className={s.grid}>
          {list.map((sh) => (
            <Thumb key={sh.file} instanceId={instanceId} shot={sh} onOpen={() => setOpen(sh.file)} actions={contextActions(`${sh.file} actions`, [
              { icon: "visibility", label: "View", onSelect: () => setOpen(sh.file) },
              ...fileActions(sh.file),
            ])} />
          ))}
        </div>
      )}

      <Dialog
        open={!!current}
        onClose={() => setOpen(null)}
        className={s.viewer}
        aria-label="Screenshot viewer"
        {...viewerActions}
        onKeyDown={(e) => {
          viewerActions?.onKeyDown(e);
          if (e.key === "ArrowLeft") step(-1);
          if (e.key === "ArrowRight") step(1);
        }}
      >
        {current && (
          <>
            <Shot instanceId={instanceId} file={current.file} />
            <div className={s.bar}>
              <IconButton icon="chevron_left" label="Previous" variant="overlay" disabled={list.length < 2} onClick={() => step(-1)} />
              <span className={s.caption}>
                <b className="mono">{current.file}</b>
                <span>
                  {taken(current)} · {megabytes(current.size)} · {index + 1} / {list.length}
                </span>
              </span>
              <IconButton icon="chevron_right" label="Next" variant="overlay" disabled={list.length < 2} onClick={() => step(1)} />
              <IconButton icon="delete" label="Delete screenshot" variant="overlay" onClick={() => setRemoving(current.file)} />
              <IconButton icon="close" label="Close" variant="overlay" autoFocus onClick={() => setOpen(null)} />
            </div>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!removing}
        title="Delete screenshot?"
        confirmLabel="Delete"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove(removing);
          setRemoving(null);
        }}
      >
        <span className="mono">{removing}</span> is deleted from the screenshots folder.
      </ConfirmDialog>
    </section>
  );
}

// Fetched only near the viewport: each one is a full-size PNG over IPC, a big folder would load them all at once.
// shortcut: full-size PNGs as thumbnails; generate small ones in Rust if big folders still feel slow.
function Thumb({ instanceId, shot, onOpen, actions }: { instanceId: string; shot: Screenshot; onOpen(): void; actions: ReturnType<typeof contextActions> }) {
  const [ref, seen] = useInView<HTMLButtonElement>();
  return (
    <button ref={ref} type="button" className={s.thumb} {...actions} title={`${shot.file} · ${taken(shot)}`} onClick={onOpen}>
      {seen && <Shot instanceId={instanceId} file={shot.file} />}
    </button>
  );
}

function Shot({ instanceId, file }: { instanceId: string; file: string }) {
  const src = useBlobUrl(`${instanceId}/${file}`, () => launcher.screenshot(instanceId, file));
  return src && <img src={src} alt={file} decoding="async" />;
}
