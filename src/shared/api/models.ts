// Mirrors of the Rust models (src-tauri/src/models). Keep in sync when those change.

export type Loader = "vanilla" | "fabric" | "quilt" | "forge" | "neoforge" | "liteloader";
export interface LoaderBuild {
  version: string;
  /** Recommended: Forge's promoted build, everyone else's non-beta. */
  stable: boolean;
}
export type AfterLaunch = "hide" | "keep" | "close";

export interface Settings {
  javaPath: string;
  ramMb: number;
  jvmArgs: string;
  width: number;
  height: number;
  fullscreen: boolean;
  afterLaunch: AfterLaunch;
  hideOtherAccessories?: boolean;
  /** Owned by the frontend (src/features/navigation/layout.ts); the backend stores it as is. null = defaults. */
  layout: unknown;
}

/** Columns a Home widget takes in the 12-column grid. */
export type Span = 3 | 4 | 6 | 8 | 12;
export interface Slot {
  id: string;
  span: Span;
}
export interface Layout {
  /** Home widgets in grid order; a widget not listed is hidden. null = the default set. */
  home: Slot[] | null;
  /** Sidebar views in the user's order (missing ones follow in default order), and the ones turned off. */
  sidebar: { order: string[]; hidden: string[] };
}

export interface Instance {
  id: string;
  name: string;
  version: string;
  loader: Loader;
  loaderVersion: string;
  /** Unix seconds, 0 = never. */
  lastPlayed: number;
  playSeconds: number;
  /** Unix seconds; 0 for old instances. */
  created: number;
  /** `data:image/...` URL; empty = loader icon. */
  icon: string;
  /** Modpack it was created from; null = made by hand. */
  pack: PackRef | null;
  settings: InstanceSettings;
  /** Group it is listed under; "" = ungrouped. */
  group: string;
  /** A game runtime plugin's build that runs instead of Java Minecraft; null = Java Minecraft. */
  runtime: RuntimeRef | null;
}

export interface RuntimeRef {
  plugin: string;
  /** The plugin's name when the instance was made. */
  name: string;
  version: string;
}

/** A build a game runtime plugin offers. */
export interface RuntimeVersion {
  id: string;
  /** The Minecraft version it plays. */
  minecraft: string;
  stable: boolean;
}

/** Overrides of the global Settings; null = use the global value. */
export interface InstanceSettings {
  javaPath: string | null;
  ramMb: number | null;
  jvmArgs: string | null;
  width: number | null;
  height: number | null;
  fullscreen: boolean | null;
  /** Command the game runs through, e.g. `gamemoderun`; "" = none. */
  wrapper: string;
  /** `KEY=VALUE` per line. */
  env: string;
}

export interface PackRef {
  /** Content source plugin id. */
  source: string;
  project: string;
  /** Version number as shown to the user. */
  version: string;
}

/** Folder an instance file lives in: mods/, resourcepacks/, shaderpacks/. */
export type ContentKind = "mod" | "resourcepack" | "shader";

export interface ModFile {
  file: string;
  enabled: boolean;
  size: number;
}

/** A folder in the instance's `saves/`. */
export interface World {
  folder: string;
  /** Unix seconds `level.dat` last changed. */
  played: number;
  /** Has an `icon.png`. */
  icon: boolean;
}

export interface Screenshot {
  file: string;
  size: number;
  /** Unix seconds. */
  taken: number;
}

/** A signed-in account; tokens stay in Rust. */
export interface Account {
  id: string;
  /** `microsoft` or the plugin id that signed it in. */
  provider: string;
  providerName: string;
  name: string;
  /** 32 hex digits. */
  uuid: string;
  selected: boolean;
}

export interface AccessoryItem {
  id: string;
  name: string;
  slot: AccessorySlot;
  conflicts: AccessorySlot[];
  colorable: boolean;
  sha256: string;
  size: number;
}

export interface AccessoryCatalog {
  format: "tn-accessories-v1";
  revision: number;
  items: AccessoryItem[];
  offline: boolean;
}

type Vec3 = [number, number, number];

export interface AccessoryModel {
  version: 1;
  texture: string;
  bones: {
    name: string;
    attachTo?: "head" | "body" | "armL" | "armR" | "legL" | "legR";
    parent?: string;
    pivot: Vec3;
    rotation?: Vec3;
    cubes: { from: Vec3; size: Vec3; uv: [number, number] }[];
  }[];
  clips: Partial<Record<"idle" | "walk" | "fly", {
    duration: number;
    tracks: Record<string, [number, number, number, number][]>;
  }>>;
}

export type AccessorySlot = "head" | "face" | "neck" | "chest" | "back" | "wings" | "hands" | "waist" | "legs" | "feet" | "tail" | "shoulders" | "pets";
export type Accessories = Partial<Record<AccessorySlot, { id: string; color?: string }>>;

export interface Outfit {
  name: string;
  slim: boolean;
  skin: string | null;
  cape: string | null;
  elytra: string | null;
  /** Omit to keep the target slot’s items, send {} to remove all. */
  accessories?: Accessories;
}

export type WardrobeSlot = Outfit & { slot: number; unavailable?: boolean };

/** A skin; `slim` = Alex model (3px arms). */
export interface Skin {
  /** The PNG as a data URL, fetched and cached by the backend. */
  texture: string;
  slim: boolean;
}

export interface Snapshot {
  settings: Settings;
  /** The active account; null when not signed in. */
  account: Account | null;
  instances: Instance[];
  modCounts: Record<string, number>;
  running: string[];
  dataDir: string;
}

export interface DeviceCode {
  userCode: string;
  verificationUri: string;
}

export type Stage = "resolving" | "java" | "loader" | "libraries" | "assets" | "runtime" | "preparing" | "starting";

export type LaunchEvent =
  | { event: "progress"; data: { stage: Stage; done: number; total: number } }
  | { event: "started" };

export interface ImportProgress {
  done: number;
  total: number;
  /** Files the user downloads by hand; they move into the pack once they land in Downloads. */
  manual: ManualFile[];
}

export interface ManualFile {
  name: string;
  page: string;
  done: boolean;
}

export interface GameExit {
  id: string;
  code: number | null;
}

export interface GameLog {
  id: string;
  line: string;
  /** Came from stderr. */
  err: boolean;
}
