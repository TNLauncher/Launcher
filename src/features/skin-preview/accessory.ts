import type { AccessoryModel } from "@/shared/api/models";

export type Pose = keyof AccessoryModel["clips"];
export type Accessory = AccessoryModel & { image: HTMLImageElement; color?: string };

export async function decodeAccessory(model: AccessoryModel): Promise<Accessory> {
  const image = new Image();
  image.src = "data:image/png;base64," + model.texture;
  await image.decode();
  return { ...model, image };
}

export function texture({ image, color }: Accessory) {
  if (!color) return image;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, image.width, image.height);
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
  for (let i = 0; i < pixels.data.length; i += 4) {
    for (let j = 0; j < 3; j++) pixels.data[i + j] *= rgb[j];
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// Flat front projection for the small catalog and wardrobe icons.
export function thumbnail(item: Accessory) {
  const transforms = new Map<string, DOMMatrix>();
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const cubes = item.bones.flatMap(bone => {
    const side = bone.attachTo?.endsWith("L") ? 1 : -1;
    const dx = bone.attachTo?.startsWith("leg") ? side * 1.9 : bone.attachTo?.startsWith("arm") ? side * 5 : 0;
    const parent = bone.parent ? transforms.get(bone.parent)! : new DOMMatrix().translate(dx);
    const [px, py] = bone.pivot;
    const matrix = parent.translate(px, py).rotate(bone.rotation?.[2] ?? 0).translate(-px, -py);
    transforms.set(bone.name, matrix);
    return bone.cubes.map(({ from: [x, y, z], size: [w, h, d], uv: [u, v] }) => {
      for (const cx of [x, x + w]) for (const cy of [y, y + h]) {
        const point = matrix.transformPoint({ x: cx, y: cy });
        left = Math.min(left, point.x);
        top = Math.min(top, point.y);
        right = Math.max(right, point.x);
        bottom = Math.max(bottom, point.y);
      }
      return { x, y, z, w, h, u: u + d, v: v + d, matrix };
    });
  });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  const scale = 94 / Math.max(right - left, bottom - top);
  ctx.imageSmoothingEnabled = false;
  ctx.translate(48, 48);
  ctx.scale(scale, scale);
  ctx.translate(-(left + right) / 2, -(top + bottom) / 2);
  const sheet = texture(item);
  for (const c of cubes.sort((a, b) => b.z - a.z)) {
    const { a, b, c: shear, d, e, f } = c.matrix;
    ctx.save();
    ctx.transform(a, b, shear, d, e, f);
    ctx.drawImage(sheet, c.u, c.v, c.w, c.h, c.x, c.y, c.w, c.h);
    ctx.restore();
  }
  return canvas.toDataURL();
}
