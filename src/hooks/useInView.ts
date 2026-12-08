import { useEffect, useRef, useState, type RefObject } from "react";

const roots = new Map<Element | null, {
  observer: IntersectionObserver;
  targets: Map<Element, (visible: boolean) => void>;
}>();

/** Observes the viewport of the nearest scroll container, including a small prefetch margin. */
export function useInView<T extends Element>(selector = "main"): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = el.closest(selector);
    let group = roots.get(root);
    if (!group) {
      const targets = new Map<Element, (visible: boolean) => void>();
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) targets.get(entry.target)?.(entry.isIntersecting);
      }, { root, rootMargin: "200px" });
      group = { observer, targets };
      roots.set(root, group);
    }
    const { observer, targets } = group;
    targets.set(el, setVisible);
    observer.observe(el);
    return () => {
      observer.unobserve(el);
      targets.delete(el);
      if (!targets.size) {
        observer.disconnect();
        roots.delete(root);
      }
    };
  }, [selector]);
  return [ref, visible];
}
