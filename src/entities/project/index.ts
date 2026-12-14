export { default as projectStyles } from "./project.module.css";

export const packColor = (c: number | null | undefined) => (c == null ? undefined : `#${c.toString(16).padStart(6, "0")}`);
