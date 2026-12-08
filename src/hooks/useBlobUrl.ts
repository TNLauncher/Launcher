import { useEffect, useState } from "react";

/** Object URL for image bytes fetched over IPC, revoked when the image leaves. */
export function useBlobUrl(key: string | null, load: () => Promise<ArrayBuffer | null>): string | null {
  const [image, setImage] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let url: string | undefined;
    load()
      .then((bytes) => {
        if (live && bytes) setImage({ key, url: (url = URL.createObjectURL(new Blob([bytes]))) });
      })
      .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // The key identifies what the loader reads.
  }, [key]);
  if (image && image.key !== key) setImage(null);
  return image?.key === key ? image.url : null;
}
