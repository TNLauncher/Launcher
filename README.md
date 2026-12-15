# TNLauncher

A fast, lightweight desktop launcher for **Minecraft: Java Edition**, built with **Tauri 2** (Rust) and **React 19** (TypeScript).

---

## Features

- **Official Microsoft Authentication** — Sign in securely with your Microsoft account via OAuth 2.0 Device Code flow. Requires a valid, licensed copy of *Minecraft: Java Edition*.
- **Isolated Instances** — Create and manage separate game instances with per-instance memory, Java runtime, window size, environment variables, and wrapper commands.
- **Mod Loaders** — First-class support for **Vanilla**, **Fabric**, **Quilt**, **Forge**, **NeoForge**, and **LiteLoader**.
- **Automatic Java Runtimes** — Automatically downloads and verifies the official Mojang Java runtime required by each Minecraft version, or lets you specify a custom Java installation.
- **Content & Modpack Management** — Manage mods, resource packs, shaders, screenshots, and live game logs per instance.
- **Sandboxed Plugin System** — Extensible through isolated iframe plugins with strict Content Security Policy (CSP) and manifest-declared host/download permissions.

---

## Authentication & Security

The built-in Microsoft sign-in requires an active *Minecraft: Java Edition* license and follows these steps.

1. **OAuth 2.0 Device Code Flow** (`login.microsoftonline.com`) — Users authenticate directly in their system browser on Microsoft's official sign-in page. TNLauncher never receives the Microsoft password.
2. **Xbox Live & XSTS Token Exchange** (`user.auth.xboxlive.com`, `xsts.auth.xboxlive.com`) — Exchanges the Microsoft token for an Xbox Live token and XSTS authorization ticket.
3. **Minecraft Services Login & Ownership Verification** (`api.minecraftservices.com`) — Authenticates with Minecraft Services and verifies game ownership against `/minecraft/profile` before adding the Microsoft profile.

Profiles also supports account providers installed as plugins. Only use trusted providers and a separate password. A provider receives its own sign-in form values and may request permission to load a Java agent. Providers that support registration or skin uploads expose those actions in Profiles. Plugin accounts do not confer Minecraft ownership or access to Microsoft services.

### TNLauncher Cosmetics

Choose a TNLauncher profile and open **Customization**. You can try textures even when offline. Saving and applying outfits require the TNLauncher account plugin (1.1.0 or later) and a successful sync. Use **Enable plugin** or **Retry** in the wardrobe to reconnect without losing your preview. Upload a 64×64 skin, select Steve (classic arms) or Alex (slim arms), and add separate 64×32 cape and elytra textures. Use PNG files up to 128 KiB each. Drag the preview to rotate it, or use the arrow keys.

**Save outfit** stores the preview in one of ten named slots on your account. Click a saved outfit to preview it, then **Apply** to wear it. Reopen the tab or use **Sync wardrobe** to fetch changes from another device. Removing a saved outfit leaves your worn appearance intact. Texture URLs are public to anyone who has the link.

For 3D accessories, update the TNLauncher account plugin to 1.2.0 or later. Pets require launcher and account plugin 1.3.0 or later and a pet-enabled catalog. Open **Customization → Accessories** and choose items. Check compatibility above **Apply**. Each viewer needs a compatible Cosmetics build. You can save outfits even if the selected instance can only show textures. After applying changes, rejoin the world to see them. Equipped boots hide cosmetic shoes, and elytra hide back items and wings.

Use **Undo** to restore a replaced item or recover a draft immediately after switching outfits. If the catalog is offline, you can still update textures in a synced slot with the same accessories. Reconnect and use **Retry** to change accessories. If a slot has missing textures, use **Sync wardrobe** to retry loading it.

With a TNLauncher account, starting a compatible Java instance selects [TNLauncher Cosmetics](https://github.com/TNLauncher/Cosmetics) automatically. Each viewer needs Cosmetics. Profile names are looked up with TNLauncher to prefer signed skins over the server fallback. A matching name is no proof of identity.

- **Minecraft 1.12.2 through 1.21.11** uses a shared Java agent for the [47 listed releases](https://github.com/TNLauncher/Cosmetics/blob/main/legacy/clients.json), including Vanilla. Launch with the instance JVM argument `-Dtncosmetics.disabled=true` to disable these skin hooks.
- **Minecraft 26.x** uses a Java agent on Vanilla and a mod on [compatible Fabric, Forge and NeoForge builds](https://github.com/TNLauncher/Cosmetics#compatibility). Disable `mods/tnlauncher-skins.jar` in the Mods tab to opt out. The filename is retained for compatibility with 1.1.0.

The launcher verifies the catalog signature and JAR SHA-256. The accessory panel and game launch check the same catalog, reusing an installed catalog for up to an hour per instance. Opening the panel does not install mods. The legacy agent stays in the launcher cache and is attached only for listed versions. Switching accounts or versions retires incompatible managed mods. Existing manual copies and known skin providers are detected by filename. See `launcher.log` for the status.


---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Rust](https://rustup.rs/) (stable)
- Platform dependencies for [Tauri 2](https://v2.tauri.app/start/prerequisites/)

### Development & Build

```sh
# Install frontend dependencies
npm install

# Run in development mode with hot reload
npm run tauri dev

# Build production installer / bundle
npm run tauri build

# Check frontend boundaries, types and backend unit tests
npm run check:fsd
npm run typecheck
cd src-tauri && cargo test
```

### Configuration

Environment variables are read from `.env` files in the project root (`.env` < `.env.local` < `.env.<mode>` < `.env.<mode>.local`):

| Variable | Description |
|---|---|
| `TN_MS_CLIENT_ID` | Microsoft Entra (Azure) Application Client ID for OAuth 2.0 Device Code sign-in. Defaults to TNLauncher's own ID |

> [!IMPORTANT]
> The Microsoft client ID hardcoded in `src-tauri/src/config.rs` belongs to TNLauncher and is approved by Microsoft for this application only. **Do not use it in other applications or forks.** If you fork TNLauncher or reuse its code, [register your own Azure application](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app), request Minecraft API access at <https://aka.ms/mce-reviewappid>, and set `TN_MS_CLIENT_ID` to your own ID.

---

## Architecture

```text
src/                         React 19 + TypeScript frontend
  app/                       Shell, view loaders, startup listeners and global styles
  pages/                     Screens and their local panels, including instance tabs
  widgets/                   Project details shared by catalog and instance pages
  features/                  Actions such as launching, importing and managing worlds
  entities/                  Launcher state, instance labels, plugin frames, skins and settings
  shared/                    IPC, backend types, route history, UI kit, libraries and assets

src-tauri/src/               Rust backend (Tauri 2)
  commands/                  Thin #[tauri::command] IPC handlers
  services/                  Application use cases (accounts, instances, launcher, mods, modpacks, skins)
  minecraft/                 Mojang & mod loader metadata, OAuth2/XSTS auth, asset/library installer, JVM builder
  plugins/                   Plugin manifest validator, CSP host serving, and RPC bridge
  storage.rs                 Atomic JSON persistence
```

The frontend follows [Feature-Sliced Design](https://feature-sliced.design/docs/reference/layers).
Each slice imports other slices only through the public entry point of a lower layer.
Use relative paths within a slice and `@/pages/home`-style imports across slices.
App and Shared have segments instead of slices. Shared exposes individual API and library
modules, assets, and the `ui` and `routes` entry points. Markdown has its own entry point
to keep its parser out of the initial bundle. `src/main.tsx` boots App.

`npm run build` checks boundaries and import cycles before compiling. To exercise the
mocked IPC scenarios, start `npm run dev` and open `/scripts/performance-check.html`,
`/scripts/context-menu-check.html` and `/scripts/wardrobe-check.html` on the dev server.

---

## Disclaimer

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**
>
> Minecraft is a trademark of Mojang Synergies AB. All Mojang and Microsoft assets, APIs, and trademarks remain the property of their respective owners.
