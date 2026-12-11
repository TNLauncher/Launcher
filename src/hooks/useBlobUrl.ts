import { useEffect, useState } from "react";

/** Object URL for image bytes fetched over IPC, revoked when the image leaves. Undefined while loading, null when unavailable. */
export function useBlobUrl(key: string | null, load: () => Promise<ArrayBuffer | null>): string | null | undefined {
  const [image, setImage] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let url: string | undefined;
    load()
      .then((bytes) => {
        if (!live) return;
        if (bytes?.byteLength) url = URL.createObjectURL(new Blob([bytes]));
        setImage({ key, url: url ?? null });
      })
      .catch(() => { if (live) setImage({ key, url: null }); });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // The key identifies what the loader reads.
  }, [key]);
  if (image && image.key !== key) setImage(null);
  return !key ? null : image?.key === key ? image.url : undefined;
}
