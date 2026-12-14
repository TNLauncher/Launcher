export async function readTexture(file: File, height: 32 | 64) {
  if (file.size > 128 * 1024) throw new Error();
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(16) !== 64 || header.getUint32(20) !== height) throw new Error();
  // Only upload pixels. Local PNGs can contain private text and other metadata.
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  image.close();
  return canvas.toDataURL("image/png");
}
