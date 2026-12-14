use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Loader {
    #[default]
    Vanilla,
    Fabric,
    Quilt,
    Forge,
    NeoForge,
    LiteLoader,
}

/// A separate game directory with its own version, loader, mods and worlds.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    pub version: String,
    pub loader: Loader,
    pub loader_version: String,
    /// Unix seconds, 0 = never.
    pub last_played: u64,
    pub play_seconds: u64,
    /// Unix seconds; 0 for instances made before this field existed.
    pub created: u64,
    /// `data:image/...` URL picked by the user; empty = loader icon.
    pub icon: String,
    /// Modpack the instance was created from; `None` = made by hand.
    pub pack: Option<PackRef>,
    /// Per-instance launch options; unset fields fall back to the global settings.
    pub settings: InstanceSettings,
    /// Group the instance is listed under; empty = ungrouped.
    pub group: String,
    /// A plugin's game that runs instead of Java Minecraft; `None` = the JVM game. `version` is then that game's Minecraft version.
    pub runtime: Option<RuntimeRef>,
    /// Pre-plugin builds stored a Modrinth project here; read once and moved into `pack`.
    #[serde(skip_serializing)]
    pub(crate) modpack_id: String,
    #[serde(skip_serializing)]
    pub(crate) modpack_version: String,
}

impl Instance {
    /// Moves the pre-plugin Modrinth fields into `pack`.
    pub fn migrate(&mut self) {
        if self.pack.is_none() && !self.modpack_id.is_empty() {
            let project = std::mem::take(&mut self.modpack_id);
            self.pack = Some(PackRef { source: "modrinth".into(), project, version: std::mem::take(&mut self.modpack_version) });
        }
    }
}

/// Overrides of the global `Settings` for one instance; `None` = use the global value.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct InstanceSettings {
    pub java_path: Option<String>,
    pub ram_mb: Option<u32>,
    pub jvm_args: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fullscreen: Option<bool>,
    /// Command the game runs through, e.g. `gamemoderun` or `mangohud`; empty = none.
    pub wrapper: String,
    /// `KEY=VALUE` per line, added to the game's environment.
    pub env: String,
}

impl InstanceSettings {
    pub fn env_vars(&self) -> impl Iterator<Item = (&str, &str)> {
        self.env.lines().filter_map(|l| l.trim().split_once('=')).map(|(k, v)| (k.trim(), v.trim())).filter(|(k, _)| !k.is_empty())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackRef {
    /// Content source plugin id.
    pub source: String,
    pub project: String,
    /// Version number as shown to the user.
    pub version: String,
}

/// The game a runtime plugin installs and starts for an instance.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeRef {
    pub plugin: String,
    /// The plugin's name when the instance was made, shown even after the plugin is gone.
    pub name: String,
    /// The plugin's build id.
    pub version: String,
}

/// Files the player adds to an instance; each kind has its own folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentKind {
    Mod,
    Resourcepack,
    Shader,
}

impl ContentKind {
    pub fn dir(self) -> &'static str {
        match self {
            Self::Mod => "mods",
            Self::Resourcepack => "resourcepacks",
            Self::Shader => "shaderpacks",
        }
    }

    pub fn ext(self) -> &'static str {
        match self {
            Self::Mod => ".jar",
            Self::Resourcepack | Self::Shader => ".zip",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModFile {
    pub file: String,
    pub enabled: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    pub file: String,
    pub size: u64,
    /// Unix seconds of the file's last change.
    pub taken: u64,
}

/// A folder in the instance's `saves/`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct World {
    pub folder: String,
    /// Unix seconds `level.dat` last changed, i.e. last played.
    pub played: u64,
    /// Has an `icon.png`.
    pub icon: bool,
}

#[cfg(test)]
mod tests {
    #[test]
    fn migrates_modrinth_fields() {
        let mut i: super::Instance = serde_json::from_str(r#"{"id":"a","modpackId":"P1","modpackVersion":"2.0"}"#).unwrap();
        i.migrate();
        assert_eq!(i.pack, Some(super::PackRef { source: "modrinth".into(), project: "P1".into(), version: "2.0".into() }));
        let json = serde_json::to_string(&i).unwrap();
        assert!(!json.contains("modpackId"), "{json}");
        let mut plain: super::Instance = serde_json::from_str(r#"{"id":"b","modpackId":""}"#).unwrap();
        plain.migrate();
        assert_eq!(plain.pack, None);
    }

    #[test]
    fn parses_env_lines() {
        let s = super::InstanceSettings { env: "A=1\n  \n=x\nnoeq\n B = two=2 ".into(), ..Default::default() };
        assert_eq!(s.env_vars().collect::<Vec<_>>(), [("A", "1"), ("B", "two=2")]);
    }
}
