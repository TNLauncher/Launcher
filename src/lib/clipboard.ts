import { isTauri } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { toast } from "@/components/ui/Toast";

export const readClipboard = () => isTauri() ? readText() : navigator.clipboard.readText();
export const writeClipboard = (text: string) => isTauri() ? writeText(text) : navigator.clipboard.writeText(text);

export async function copyText(text: string) {
  try {
    await writeClipboard(text);
    toast("Copied to clipboard", "info", "content_copy");
  } catch {
    toast("Could not copy to clipboard", "critical");
  }
}
