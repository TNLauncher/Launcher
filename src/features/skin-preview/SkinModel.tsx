import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { texture, type Accessory, type Pose } from "./accessory";
import { cx } from "@/shared/lib/cx";
import type { AccessoryItem, Skin } from "@/shared/api/models";
import { useSheet } from "@/entities/skin";
import s from "./skin.module.css";

type V2 = [number, number];
type V3 = [number, number, number];
interface Part {
  name: string;
  /** Pivot in skin pixels from the model's center, y down: limbs swing from the top, the head turns on the neck. */
  at: V2;
  center: V3;
  box: V3;
  base: V2;
  over: V2;
  /** How far the second layer stands off the first, in skin pixels (the game uses 0.5 for the hat, 0.25 elsewhere). */
  inflate: number;
}

function parts(slim: boolean): Part[] {
  const a = slim ? 3 : 4;
  return [
    { name: "head", at: [0, -8], center: [0, -4, 0], box: [8, 8, 8], base: [0, 0], over: [32, 0], inflate: 0.5 },
    { name: "body", at: [0, -8], center: [0, 6, 0], box: [8, 12, 4], base: [16, 16], over: [16, 32], inflate: 0.25 },
    { name: "armR", at: [-5, -6], center: [1 - a / 2, 4, 0], box: [a, 12, 4], base: [40, 16], over: [40, 32], inflate: 0.25 },
    { name: "armL", at: [5, -6], center: [a / 2 - 1, 4, 0], box: [a, 12, 4], base: [32, 48], over: [48, 48], inflate: 0.25 },
    { name: "legR", at: [-1.9, 4], center: [0, 6, 0], box: [4, 12, 4], base: [0, 16], over: [0, 32], inflate: 0.25 },
    { name: "legL", at: [1.9, 4], center: [0, 6, 0], box: [4, 12, 4], base: [16, 48], over: [0, 48], inflate: 0.25 },
  ];
}

/** Minecraft's box UV net: the six faces of a w×h×d box whose texture starts at (u, v). */
function faces([w, h, d]: V3, [u, v]: V2) {
  return [
    { side: "front", size: [w, h], uv: [u + d, v + d], turn: "", depth: d / 2 },
    { side: "back", size: [w, h], uv: [u + 2 * d + w, v + d], turn: "rotateY(180deg)", depth: d / 2 },
    { side: "right", size: [d, h], uv: [u + d + w, v + d], turn: "rotateY(90deg)", depth: w / 2 },
    { side: "left", size: [d, h], uv: [u, v + d], turn: "rotateY(-90deg)", depth: w / 2 },
    { side: "top", size: [w, d], uv: [u + d, v], turn: "rotateX(90deg)", depth: h / 2 },
    { side: "bottom", size: [w, d], uv: [u + d + w, v], turn: "rotateX(-90deg)", depth: h / 2 },
  ] as const;
}

/** `seam`: base faces grow by this many screen pixels so neighbors overlap and no background shows at the edges. */
function Box({ box, uv, px, center: [x, y, z], inflate = 0, textured, seam = 0 }: { box: V3; uv: V2; px: number; center: V3; inflate?: number; textured: boolean; seam?: number }) {
  const [sx, sy, sz] = box.map((n) => (n + 2 * inflate) / n);
  return (
    <div className={s.box} style={{ transform: `translate3d(${x * px}px, ${y * px}px, ${-z * px}px) scale3d(${sx}, ${sy}, ${sz})` }}>
      {faces(box, uv).map((f) => {
        const [fw, fh] = [f.size[0] * px, f.size[1] * px];
        return (
          <div
            key={f.side} data-face={f.side}
            className={cx(s.face, s[f.side], !textured && s.bare)}
            style={{
              width: fw,
              height: fh,
              // -1: the antialiasing border (skin.module.css) sits outside the face.
              left: -fw / 2 - 1,
              top: -fh / 2 - 1,
              transform: `${f.turn} translateZ(${f.depth * px}px)${seam ? ` scale(${(fw + seam) / fw}, ${(fh + seam) / fh})` : ""}`,
              backgroundPosition: textured ? `${-f.uv[0] * px}px ${-f.uv[1] * px}px` : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

const REST = { x: -8, y: -28 };
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Equipped = Accessory & Pick<AccessoryItem, "id" | "slot" | "name">;
type Bone = Accessory["bones"][number];
function Joint({ item, bone, pose, px, still }: { item: Accessory; bone: Bone; pose: Pose; px: number; still: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const clip = item.clips[pose];
  const track = clip?.tracks[bone.name];
  // Minecraft +Z points away from the viewer, CSS +Z towards them.
  const [x, y, z] = bone.rotation ?? [0, 0, 0];
  const rotate = (rx = 0, ry = 0, rz = 0) =>
    `rotateZ(${z + rz}deg) rotateY(${-y - ry}deg) rotateX(${-x - rx}deg)`;
  useLayoutEffect(() => {
    if (!clip || !Array.isArray(track)) return;
    const animation = ref.current!.animate(track.map(([t, rx, ry, rz]) => ({
      transform: rotate(rx, ry, rz), offset: t / clip.duration,
    })), { duration: clip.duration * 1000, iterations: Infinity });
    return () => animation.cancel();
  }, [clip, track, x, y, z]);
  useLayoutEffect(() => {
    for (const animation of ref.current!.getAnimations()) still ? animation.pause() : animation.play();
  }, [clip, track, x, y, z, still]);
  const [a, b, c] = bone.pivot;
  return <div ref={ref} data-bone={bone.name} className={s.joint} style={{
    transformOrigin: `${a * px}px ${b * px}px ${-c * px}px`, transform: rotate(),
  }}>
    {bone.cubes.map(({ from: [u, v, w], size, uv }, i) =>
      <Box key={i} box={size} uv={uv} px={px} textured seam={0.4}
        center={[u + size[0] / 2, v + size[1] / 2, w + size[2] / 2]} />)}
    {item.bones.filter(child => child.parent === bone.name).map(child =>
      <Joint key={child.name} item={item} bone={child} pose={pose} px={px} still={still} />)}
  </div>;
}

function Attachment({ item, bone, pose, px, still, dim, hover }: {
  dim: boolean; hover: boolean; item: Equipped; bone: Bone; pose: Pose; px: number; still: boolean;
}) {
  const src = useMemo(() => {
    const sheet = texture(item);
    return sheet instanceof HTMLCanvasElement ? sheet.toDataURL() : sheet.src;
  }, [item.image, item.color]);
  return <div data-accessory={item.id} data-slot={item.slot}
    className={cx(s.joint, s.attachment, dim && s.dim, hover && s.hover)} style={{
      "--skin": `url("${src}")`, "--sheet": `${item.image.width * px}px`,
    } as CSSProperties}>
    <Joint item={item} bone={bone} pose={pose} px={px} still={still} />
  </div>;
}

/**
 * A Minecraft player in CSS 3D: drag (with a little momentum) or use the arrow keys to turn it, double-click or
 * Home to face front again. Without a skin it is a plain silhouette.
 */
export function SkinModel({ skin, px, label, onTurn, cape, elytra, back, accessories = [], pose = "idle", paused,
  zoom = 1, offset = 0, shift = 0, camera, onReset, onZoom, focused, onPick, zooming }: {
  skin: Skin | null | undefined; px: number; label: string; onTurn?(): void;
  cape?: string | null; elytra?: string | null; back?: boolean;
  accessories?: Equipped[]; pose?: Pose; paused?: boolean; zoom?: number; offset?: number;
  shift?: number; focused?: string; onPick?(id?: string): void; zooming?: boolean;
  camera?: number; onReset?(): void; onZoom?(delta: number): void;
}) {
  const sheet = useSheet(skin);
  const scene = useRef<HTMLDivElement>(null);
  const model = useRef<HTMLDivElement>(null);
  const rest = back ? { x: -6, y: 166 } : REST;
  const turn = useRef({ ...rest });
  const savedTurn = useRef<typeof turn.current>(undefined);
  const clickedAccessory = useRef(false);
  const drag = useRef<{ x: number; y: number; t: number; v: number; moved: boolean; item?: string } | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number }>();
  const hit = (target: EventTarget) => (target as Element).closest<HTMLElement>("[data-accessory]")?.dataset.accessory;
  const hovered = onPick && hover && accessories.find(item => item.id === hover.id);
  const spin = useRef(0);
  const [dragging, setDragging] = useState(false);
  // The window hides while the game runs; the idle loop should not keep the compositor busy behind it.
  const [hidden, setHidden] = useState(document.hidden);
  const [reduce, setReduce] = useState(reducedMotion);
  const still = !!paused || hidden || reduce;
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(media.matches);
    media.addEventListener("change", update);
    const onChange = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      media.removeEventListener("change", update);
    };
  }, []);

  const apply = () => {
    if (model.current) model.current.style.transform = `rotateX(${turn.current.x}deg) rotateY(${turn.current.y}deg)`;
    scene.current?.setAttribute("aria-valuenow", String(Math.round(((turn.current.y % 360) + 360) % 360)));
  };
  const rotate = (dx: number, dy: number) => {
    if (model.current) model.current.style.transition = "none";
    onTurn?.();
    turn.current.y += dx;
    turn.current.x = Math.max(-35, Math.min(35, turn.current.x + dy));
    apply();
  };
  const reset = () => {
    cancelAnimationFrame(spin.current);
    turn.current = { ...rest };
    onReset?.();
    apply();
  };
  useLayoutEffect(() => {
    if (focused) {
      cancelAnimationFrame(spin.current);
      savedTurn.current ??= { ...turn.current };
    } else if (savedTurn.current) {
      cancelAnimationFrame(spin.current);
      if (model.current) model.current.style.transition = "";
      turn.current = savedTurn.current;
      savedTurn.current = undefined;
    }
  }, [focused]);
  useLayoutEffect(() => {
    cancelAnimationFrame(spin.current);
    if (camera !== undefined && model.current) model.current.style.transition = "";
    // Keep the nearest equivalent angle after a full spin.
    const y = rest.y + Math.round((turn.current.y - rest.y) / 360) * 360;
    turn.current = { x: rest.x, y };
  }, [camera === undefined ? sheet : camera, back]);
  useEffect(() => {
    if (still) cancelAnimationFrame(spin.current);
  }, [still]);
  // Sync before paint in case `turn` moved imperatively (coast/drag) since the last render.
  useLayoutEffect(apply);
  useEffect(() => () => cancelAnimationFrame(spin.current), []);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    setHover(undefined);
    cancelAnimationFrame(spin.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, v: 0, moved: false, item: hit(e.target) };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    if (!d.moved) {
      if (onPick && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 5) return;
      d.moved = true;
      setDragging(true);
    }
    const dx = (e.clientX - d.x) * 0.6;
    rotate(dx, -(e.clientY - d.y) * 0.3);
    // Degrees per ms, smoothed so one jittery sample does not decide the fling.
    d.v = 0.7 * d.v + (0.3 * dx) / Math.max(1, e.timeStamp - d.t);
    Object.assign(d, { x: e.clientX, y: e.clientY, t: e.timeStamp });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || e.type !== "pointerup") return;
    clickedAccessory.current = !!d.item || d.moved;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 5) onPick?.(d.item);
      return;
    }
    if (still) return;
    // Coast: the release speed decays to rest in about half a second.
    let v = d.v * 16;
    const coast = () => {
      if (Math.abs(v) < 0.05) return;
      rotate(v, 0);
      v *= 0.92;
      spin.current = requestAnimationFrame(coast);
    };
    spin.current = requestAnimationFrame(coast);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = ({ ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] } as Record<string, V2>)[e.key];
    if (step) rotate(...step);
    else if (e.key === "Home") reset();
    else if (onZoom && ["+", "=", "-"].includes(e.key)) onZoom(e.key === "-" ? -1 : 1);
    else return;
    e.preventDefault();
  };

  const textured = !!sheet;
  return (
    <div
      ref={scene}
      className={cx(s.scene, camera !== undefined && s.editor, onPick && s.interactive, zooming && s.zooming,
        (dragging || still) && s.still, paused && s.paused, s[pose])}
      style={{ "--skin": sheet ? `url("${sheet}")` : "none", "--sheet": `${64 * px}px`, width: 20 * px, height: 36 * px } as CSSProperties}
      role="slider"
      aria-roledescription="turntable"
      aria-label={label}
      aria-keyshortcuts={onZoom ? "ArrowLeft ArrowRight ArrowUp ArrowDown Home Plus -" : undefined}
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={Math.round(((turn.current.y % 360) + 360) % 360)}
      tabIndex={0}
      onPointerOver={onPick && (e => {
        if (drag.current || e.pointerType === "touch") return;
        const id = hit(e.target);
        if (!id) return setHover(undefined);
        if (id === hover?.id) return;
        const rect = e.currentTarget.getBoundingClientRect();
        setHover({ id, x: e.clientX - rect.left, y: e.clientY - rect.top });
      })}
      onPointerLeave={() => setHover(undefined)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
      onKeyDown={onKeyDown}
      onDoubleClick={() => { if (!onPick || !clickedAccessory.current) reset(); }}
    >
      {/* Keyed so a new skin swings in once it is ready; nothing is drawn while it loads. */}
      {sheet !== undefined && <div className={s.joint} style={{ transform: `scale3d(${zoom}, ${zoom}, ${zoom}) translate3d(${shift * px}px, ${offset * px}px, 0)` }}>
        <div key={sheet ?? "bare"} className={s.enter}>
          <div ref={model} className={s.model} style={{ transform: `rotateX(${turn.current.x}deg) rotateY(${turn.current.y}deg)` }}>
            <div className={s.flight}>
              {elytra ? [-1, 1].map(side => (
                <div key={side} className={s.joint} style={{
                  "--skin": `url("${elytra}")`,
                  transform: `translate3d(${side * px}px, ${-8 * px}px, ${-4 * px}px) scaleX(${side}) rotateZ(-19deg) rotateX(-15deg) translateX(${5 * px}px)`,
                } as CSSProperties}>
                  <Box box={[10, 20, 2]} uv={[22, 0]} px={px} center={[0, 10, 0]} textured />
                </div>
              )) : cape && (
                <div className={s.joint} style={{
                  "--skin": `url("${cape}")`,
                  transform: `translate3d(0, ${-8 * px}px, ${-3 * px}px) rotateX(-12deg) rotateY(180deg)`,
                } as CSSProperties}>
                  <Box box={[10, 16, 1]} uv={[0, 0]} px={px} center={[0, 8, 0]} textured />
                </div>
              )}
              {parts(!!skin?.slim).map(p => (
                <div key={p.name} className={s.joint} style={{ transform: `translate3d(${p.at[0] * px}px, ${p.at[1] * px}px, 0)` }}>
                  <div className={cx(s.limb, s[p.name])}>
                    <Box box={p.box} uv={p.base} px={px} center={p.center} textured={textured} seam={1} />
                    {textured && <Box box={p.box} uv={p.over} px={px} center={p.center} inflate={p.inflate} textured />}
                    {accessories.map(item => item.bones.filter(bone => bone.attachTo === p.name).map(bone =>
                      <Attachment key={item.id + ":" + bone.name} item={item}
                        dim={!!focused && focused !== item.id} hover={hovered?.id === item.id} bone={bone} pose={pose} px={px} still={still} />))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>}
      {hovered && hover && <span key={hover.id} className={s.tip} style={{ left: hover.x, top: hover.y }}>{hovered.name}</span>}
    </div>
  );
}
