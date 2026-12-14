import type { InstanceSettings, Settings, Snapshot } from "@/shared/api/models";
import type { LaunchProgress } from "./progress";

export interface LaunchError {
  id: string;
  world?: string;
  message: string;
}

export interface LaunchState {
  /** Id of the instance installing/starting; its progress is in `useProgress()`. */
  busyId: string | null;
  quitId: string | null;
  progress: LaunchProgress | null;
  error: LaunchError | null;
  /** `world`: a `saves/` folder to open straight away. */
  launch(id: string, world?: string): Promise<void>;
  clearError(): void;
}

export interface LauncherState extends LaunchState {
  snapshot: Snapshot | null;
  initError: unknown;
  selectedId: string;
  select(id: string): void;
  refresh(): Promise<void>;
  saveSettings(settings: Settings): Promise<void>;
  saveInstanceSettings(id: string, settings: InstanceSettings): Promise<void>;
  isRunning(id: string): boolean;
}
