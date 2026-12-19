use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::f32::consts::TAU;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Key {
    pub id: u8,
    pub name: String,
    pub flags: u16,
    pub pos: usize,
    pub vk: u16,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Layout {
    pub model: String,
    pub device: u32,
    pub name: String,
    pub width: usize,
    pub keys: Vec<Key>,
}
pub fn layouts() -> Vec<Layout> {
    let mut out = Vec::<Layout>::new();
    let mut model = String::new();
    let mut width = 12;
    for line in String::from_utf8_lossy(include_bytes!("../vendor/devices.csv")).lines() {
        let f: Vec<_> = line
            .trim()
            .trim_end_matches(',')
            .trim_matches('\'')
            .split("','")
            .collect();
        let number = |i: usize| f.get(i).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
        match f[0] {
            "3" if f.len() > 1 => {
                model = f[1].into();
                width = 12;
            }
            "2" if number(1) == 0 => width = number(2).clamp(1, 80) as usize,
            "0" if f.len() > 3 => out.push(Layout {
                model: model.clone(),
                device: number(1) << 16 | number(2),
                name: f[3].into(),
                width,
                keys: vec![],
            }),
            "1" if f.len() > 3 => {
                if let Some(l) = out.last_mut() {
                    let id = number(1) as u8;
                    if l.keys.iter().any(|k| k.id == id) {
                        continue;
                    }
                    let pos = if f.len() >= 6 {
                        number(5) as usize
                    } else {
                        1024 + id as usize
                    };
                    l.keys.push(Key {
                        id,
                        name: f[3].into(),
                        flags: number(2) as u16,
                        pos,
                        // The CSV packs the extended-key marker above the VK byte.
                        // GetAsyncKeyState and saved layouts both use the VK alone.
                        vk: ((number(2) >> 16) & 0xff) as u16,
                    });
                }
            }
            _ => {}
        }
    }
    out.retain(|l| !l.keys.is_empty());
    for l in &mut out {
        l.keys.sort_by_key(|k| k.pos);
    }
    out
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Curve {
    pub fan: usize,
    pub sensor: String,
    pub points: Vec<[u8; 2]>,
}
impl Curve {
    pub fn at(&self, t: f64) -> Result<u8, String> {
        let p = &self.points;
        if p.len() < 2
            || p.len() > 24
            || p[0][0] != 0
            || p.last().unwrap()[0] != 100
            || p.last().unwrap()[1] != 100
            || p.windows(2)
                .any(|w| w[0][0] >= w[1][0] || w[0][1] > w[1][1])
        {
            return Err("曲线需要从 0°C 开始，随温度上升，终点为 100°C / 100%".into());
        }
        if !t.is_finite() || !(1.0..=125.).contains(&t) {
            return Err("温度不可用，已停止手动调节".into());
        }
        if t >= 95.0 {
            return Ok(100);
        }
        let w = p.windows(2).find(|w| t <= w[1][0] as f64).unwrap();
        Ok((w[0][1] as f64
            + (t - w[0][0] as f64) * (w[1][1] - w[0][1]) as f64 / (w[1][0] - w[0][0]) as f64)
            .round() as u8)
    }
}
pub fn demand(
    curves: &[Curve],
    fans: usize,
    values: &BTreeMap<String, f64>,
) -> Result<Vec<u8>, String> {
    if fans == 0 || fans > 32 || curves.iter().any(|c| c.fan >= fans) {
        return Err("请根据本机风扇重新设置曲线".into());
    }
    let mut v = vec![None; fans];
    for c in curves {
        if !c.sensor.starts_with("temp:") {
            return Err("只能用温度传感器控制风扇".into());
        }
        let t = *values.get(&c.sensor).ok_or("温度传感器离线，停止调节")?;
        v[c.fan] = Some(c.at(t)?.max(v[c.fan].unwrap_or(0)));
    }
    v.into_iter()
        .collect::<Option<Vec<u8>>>()
        .ok_or_else(|| "每个风扇至少需要一条有效曲线".into())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Zone {
    pub ids: Vec<u8>,
    pub effect: String,
    pub a: String,
    pub b: String,
    pub speed: u8,
    pub sensor: String,
    pub low: i16,
    pub high: i16,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Light {
    #[serde(default)]
    pub custom: Option<Layout>,
    pub device: u32,
    pub layout: usize,
    pub brightness: u8,
    pub zones: Vec<Zone>,
    pub gamma: bool,
    pub dim: u8,
    pub indicators: bool,
    pub white: [u8; 3],
    pub hardware: i8,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Profile {
    pub name: String,
    pub light: Option<Light>,
    pub curves: Vec<Curve>,
    pub power: Option<u8>,
    pub apps: String,
    pub source: String,
    pub priority: bool,
    pub foreground: bool,
    pub shortcut: u8,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SensorPref {
    pub alias: String,
    pub hidden: bool,
    pub alarm: bool,
    pub below: bool,
    pub threshold: f64,
    pub tray: bool,
    pub color: String,
    pub invert: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub widget_style: WidgetStyle,
    pub profiles: Vec<Profile>,
    pub active: usize,
    pub prefs: BTreeMap<String, SensorPref>,
    pub interval: u64,
    pub theme: String,
    pub solid: bool,
    #[serde(default = "default_blur")]
    pub glass_blur: u8,
    pub minimize: bool,
    pub start_hidden: bool,
    pub disks: bool,
    pub pause_dc: bool,
    pub dim_dc: bool,
    pub off_dc: bool,
    pub pause_fx_dc: bool,
    pub dim_idle: u32,
    pub hotkeys: bool,
    pub g_key: Option<bool>,
    pub mini_widget: Option<bool>,
    pub widget_refraction: bool,
    pub mode_names: BTreeMap<String, String>,
    pub max_boost: Vec<u8>,
    pub numblink: bool,
    pub auto_update: bool,
}
#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WidgetStyle {
    #[default]
    Glass,
    Island,
}
fn default_blur() -> u8 {
    40
}
impl Config {
    pub fn game_key_enabled(&self, info: &serde_json::Value) -> bool {
        info["admin"] == true
            && info["firmware"] == true
            && info["gmode"] == true
            && (if info["dellG"] == true {
                self.g_key.unwrap_or(true)
            } else {
                self.hotkeys
            })
    }
    pub fn check(&self) -> Result<(), String> {
        if self.glass_blur > 100 {
            return Err("背景模糊程度应在 0 到 100 之间".into());
        }
        if !(500..=10000).contains(&self.interval)
            || self.profiles.is_empty()
            || self.profiles.len() > 40
            || self.active >= self.profiles.len()
            || self.prefs.len() > 512
            || self.max_boost.iter().any(|x| !(100..=150).contains(x))
        {
            return Err("配置中的采样间隔、风扇上限或方案数量有误".into());
        }
        for p in &self.profiles {
            if p.name.trim().is_empty()
                || p.name.chars().count() > 32
                || p.curves.len() > 128
                || p.apps.len() > 2048
                || p.shortcut > 9
            {
                return Err("方案名称或规则无效".into());
            }
            for c in &p.curves {
                c.at(40.)?;
            }
            if let Some(l) = &p.light {
                l.check()?;
            }
        }
        Ok(())
    }
    pub fn choose(&self, ac: Option<bool>, apps: &[String], focus: &str) -> usize {
        self.profiles
            .iter()
            .enumerate()
            .skip(1)
            .filter(|(_, p)| {
                if p.power == Some(crate::board::G_MODE as u8) && ac != Some(true) {
                    return false;
                }
                let source = match p.source.as_str() {
                    "ac" => ac == Some(true),
                    "dc" => ac == Some(false),
                    _ => true,
                };
                let app = p
                    .apps
                    .split([';', ',', '；', '\n'])
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| !s.is_empty())
                    .any(|s| {
                        let matches = |a: &str| {
                            a == s
                                || a.rsplit('\\').next() == Some(&s)
                                || (s.ends_with('\\') && a.starts_with(&s))
                        };
                        if p.foreground {
                            matches(focus)
                        } else {
                            apps.iter().any(|a| matches(a))
                        }
                    });
                source
                    && if p.apps.trim().is_empty() {
                        p.source == "ac" || p.source == "dc"
                    } else {
                        app
                    }
            })
            .max_by_key(|(i, p)| (p.priority, !p.apps.trim().is_empty(), std::cmp::Reverse(*i)))
            .map_or(0, |(i, _)| i)
    }
}
pub fn rgb(s: &str) -> Result<[u8; 3], String> {
    if !s.starts_with('#') || s.len() != 7 || !s.is_ascii() {
        return Err("请选择有效的颜色".into());
    }
    let n = u32::from_str_radix(&s[1..], 16).map_err(|_| "颜色格式有误")?;
    Ok([(n >> 16) as u8, (n >> 8) as u8, n as u8])
}
#[derive(Default)]
pub struct Inputs<'a> {
    pub t: f32,
    pub values: Option<&'a BTreeMap<String, f64>>,
    pub peak: Option<f32>,
    pub screen: Vec<[u8; 3]>,
    pub down: Vec<u16>,
}
impl Light {
    pub fn resolve<'a>(&'a self, maps: &'a [Layout]) -> Result<&'a Layout, String> {
        let layout = self
            .custom
            .as_ref()
            .or_else(|| maps.get(self.layout))
            .ok_or("布局已变更，请重新选择")?;
        if layout.device != self.device {
            return Err("灯光设备与布局不匹配".into());
        }
        Ok(layout)
    }
    pub fn check(&self) -> Result<(), String> {
        if let Some(map) = &self.custom {
            if map.device != self.device
                || map.width == 0
                || map.width > 32
                || map.keys.is_empty()
                || map.keys.len() > 192
                || map.name.len() > 128
                || map.model.len() > 128
            {
                return Err("自定义布局格式有误".into());
            }
            let mut seen = std::collections::BTreeSet::new();
            for k in &map.keys {
                if k.id > 191
                    || k.pos > 1023
                    || k.vk > 254
                    || k.name.len() > 80
                    || !seen.insert(k.id)
                {
                    return Err("请检查灯号、按键名称和网格位置".into());
                }
            }
        }

        if self.brightness > 100
            || self.dim > 100
            || self.zones.is_empty()
            || self.zones.len() > 64
            || !(-1..=15).contains(&self.hardware)
        {
            return Err("亮度或灯区设置有误".into());
        }
        for z in &self.zones {
            rgb(&z.a)?;
            rgb(&z.b)?;
            if z.ids.len() > 256
                || z.speed > 100
                || z.low >= z.high
                || !matches!(
                    z.effect.as_str(),
                    "static"
                        | "pulse"
                        | "morph"
                        | "breath"
                        | "spectrum"
                        | "wave"
                        | "grid"
                        | "radial"
                        | "sensor"
                        | "alert"
                        | "audio"
                        | "screen"
                        | "key"
                        | "stars"
                        | "off"
                )
            {
                return Err("请检查灯效类型、速度及阈值".into());
            }
        }
        Ok(())
    }
    pub fn render(&self, l: &Layout, input: &Inputs) -> Result<Vec<[u8; 4]>, String> {
        self.check()?;
        if l.device != self.device {
            return Err("设备和布局不匹配".into());
        }
        let mut colors = Vec::new();
        for (idx, k) in l.keys.iter().enumerate() {
            if k.flags & 1 != 0 || (k.flags & 2 != 0 && !self.indicators) {
                continue;
            }
            let Some(z) = self
                .zones
                .iter()
                .rev()
                .find(|z| z.ids.is_empty() || z.ids.contains(&k.id))
            else {
                continue;
            };
            let x = if k.pos < 1024 {
                (k.pos % l.width) as f32 / l.width as f32
            } else {
                idx as f32 / l.keys.len() as f32
            };
            let y = if k.pos < 1024 {
                (k.pos / l.width) as f32 / 6.
            } else {
                0.5
            };
            let phase = input.t * (0.07 + z.speed as f32 / 80.);
            let sin = |a: f32| 0.5 - 0.5 * (a * TAU).cos();
            let mut a = rgb(&z.a)?;
            let mut b = rgb(&z.b)?;
            let t = match z.effect.as_str() {
                "pulse" => {
                    b = [0; 3];
                    if phase.fract() > 0.5 { 1. } else { 0. }
                }
                "off" => {
                    a = [0; 3];
                    0.
                }
                "morph" => sin(phase),
                "breath" => {
                    b = [0; 3];
                    sin(phase)
                }
                "grid" => sin(x + y - phase),
                "radial" => sin((x - 0.5).hypot(y - 0.5) * 2. - phase),
                "stars" => sin(phase * (0.2 + x) + y * 53. + x * 37.).powi(7),
                "wave" | "spectrum" => {
                    let h = phase - if z.effect == "wave" { x } else { 0. };
                    a = std::array::from_fn(|c| (255. * sin(h - c as f32 / 3.)) as u8);
                    0.
                }
                "audio" => input.peak.ok_or("无法读取播放设备的音量")?,
                "screen" => {
                    a = *input
                        .screen
                        .get((x * input.screen.len() as f32) as usize)
                        .ok_or("屏幕取色不可用")?;
                    0.
                }
                "key" => {
                    if k.vk > 0 && input.down.contains(&k.vk) {
                        1.
                    } else {
                        0.
                    }
                }
                "sensor" | "alert" => {
                    let v = *input
                        .values
                        .and_then(|m| m.get(&z.sensor))
                        .ok_or("灯效关联的传感器离线")? as f32;
                    if z.effect == "alert" {
                        if v >= z.high as f32 { sin(phase) } else { 0. }
                    } else {
                        ((v - z.low as f32) / (z.high as f32 - z.low as f32)).clamp(0., 1.)
                    }
                }
                _ => 0.,
            };
            let mut row = [k.id, 0, 0, 0];
            for c in 0..3 {
                let v = (a[c] as f32 * (1. - t) + b[c] as f32 * t) / 255.;
                row[c + 1] =
                    (if self.gamma { v.powf(2.2) } else { v } * self.white[c] as f32).round() as u8;
            }
            colors.push(row);
        }
        if colors.is_empty() {
            return Err("没有可写的灯位，检查分区和映射".into());
        }
        Ok(colors)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn glass_preference_migrates_and_preserves_zero() {
        let mut c: Config = serde_json::from_str(
            r#"{"theme":"light","interval":1500,"profiles":[{"name":"工作","light":null,"curves":[],"power":null,"apps":"","source":"","priority":false,"foreground":false,"shortcut":0}]}"#,
        )
        .unwrap();
        assert_eq!(c.glass_blur, 40);
        assert_eq!(c.widget_style, WidgetStyle::Glass);
        c.widget_style = WidgetStyle::Island;
        c.widget_refraction = true;
        c.glass_blur = 0;
        c.check().unwrap();
        let imported: Config = serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert_eq!(imported.glass_blur, 0);
        assert_eq!(imported.widget_style, WidgetStyle::Island);
        assert!(imported.widget_refraction);
        assert_eq!(imported.profiles[0].name, "工作");
        c.glass_blur = 101;
        assert!(c.check().is_err());
    }
    fn curve(id: &str) -> Curve {
        Curve {
            fan: 0,
            sensor: id.into(),
            points: vec![[0, 0], [50, 20], [80, 80], [100, 100]],
        }
    }
    #[test]
    fn hot_sensor_wins() {
        let c = [curve("temp:0"), curve("temp:1")];
        let mut v = BTreeMap::from([("temp:0".into(), 45.), ("temp:1".into(), 70.)]);
        assert_eq!(demand(&c, 1, &v).unwrap(), [60]);
        assert!(demand(&c, 2, &v).is_err());
        v.remove("temp:0");
        assert!(demand(&c, 1, &v).is_err());
    }
    #[test]
    fn thermal_guard() {
        let mut c = curve("temp:1");
        assert_eq!(c.at(95.).unwrap(), 100);
        assert!(c.at(f64::NAN).is_err());
        c.points[2][0] = 50;
        assert!(c.at(70.).is_err())
    }
    #[test]
    fn g16_map() {
        let m = layouts();
        let g = m.iter().find(|l| l.model.contains("G16 7630")).unwrap();
        assert_eq!(g.device, (3426 << 16) + 52412);
        assert!(g.keys.len() > 80);
        assert_eq!(g.width, 16);
        assert_eq!(g.keys[0].name, "ESC");
    }
}
#[cfg(test)]
mod regression {
    use super::*;
    fn lamp() -> Light {
        serde_json::from_value(serde_json::json!({"layout":9999,"device":224540480,"custom":{"model":"custom","device":224540480,"name":"键盘","width":2,"keys":[{"id":0,"name":"A","flags":0,"vk":65,"pos":0},{"id":1,"name":"Power","flags":1,"vk":0,"pos":1}]},"brightness":80,"zones":[{"ids":[],"effect":"static","a":"#ff0000","b":"#000000","speed":45,"sensor":"cpu","low":0,"high":90}],"dim":20,"gamma":false,"indicators":false,"white":[255,255,255],"hardware":-1})).unwrap()
    }
    #[test]
    fn layer_and_protected_power() {
        let mut l = lamp();
        let mut z = l.zones[0].clone();
        z.ids = vec![0];
        z.a = "#00ff80".into();
        l.zones.push(z);
        let map = l.resolve(&[]).unwrap();
        assert_eq!(
            l.render(map, &Inputs::default()).unwrap(),
            [[0, 0, 255, 128]]
        );
    }
    #[test]
    fn g16_compatible_layout_survives_save_and_reload() {
        let mut l = lamp();
        let mut map = layouts()
            .into_iter()
            .find(|m| m.model.contains("G16 7630") && m.device == 0x0d62_ccbc)
            .unwrap();
        map.device = l.device;
        map.keys.retain(|k| k.pos < 1024);
        let vk = |name: &str| map.keys.iter().find(|k| k.name == name).unwrap().vk;
        assert_eq!((vk("HOME"), vk("UP"), vk("Right Ctrl")), (0x24, 0x26, 0xa3));
        assert_eq!(vk("W"), 0x57);
        l.custom = Some(map);
        l.check().unwrap();
        let saved = serde_json::to_vec(&l).unwrap();
        let loaded: Light = serde_json::from_slice(&saved).unwrap();
        loaded.check().unwrap();
        assert_eq!(l, loaded);
    }
    #[test]
    fn untrusted_map_rejected() {
        let mut l = lamp();
        l.custom.as_mut().unwrap().keys[0].vk = 0x124;
        assert!(l.check().is_err());
        let mut l = lamp();
        l.custom.as_mut().unwrap().width = 0;
        assert!(l.check().is_err());
        let mut l = lamp();
        l.custom.as_mut().unwrap().device = 0;
        assert!(l.check().is_err());
    }
    #[test]
    fn signal_loss_does_not_turn_into_zero() {
        let mut l = lamp();
        l.zones[0].effect = "sensor".into();
        assert!(
            l.render(l.resolve(&[]).unwrap(), &Inputs::default())
                .is_err()
        );
    }
    #[test]
    fn priority_and_power() {
        let p = Profile {
            name: "日常".into(),
            light: None,
            curves: vec![],
            power: None,
            apps: "".into(),
            source: "any".into(),
            priority: false,
            foreground: false,
            shortcut: 0,
        };
        let mut cfg = Config {
            profiles: vec![p.clone(), p.clone(), p],
            interval: 1500,
            ..Default::default()
        };
        cfg.profiles[1].apps = "Game.exe".into();
        cfg.profiles[2].source = "dc".into();
        cfg.profiles[2].priority = true;
        let apps = vec!["c:\\games\\game.exe".into()];
        assert_eq!(cfg.choose(Some(true), &apps, ""), 1);
        assert_eq!(cfg.choose(Some(false), &apps, ""), 2);
        assert_eq!(cfg.choose(None, &[], ""), 0);
    }
}

#[test]
fn dell_g_key_is_independent_and_requires_firmware() {
    let mut cfg = Config::default();
    let mut machine = serde_json::json!({"dellG":true,"admin":true,"firmware":true,"gmode":true});
    assert!(cfg.game_key_enabled(&machine));
    cfg.g_key = Some(false);
    cfg.hotkeys = true;
    assert!(!cfg.game_key_enabled(&machine));
    cfg.g_key = Some(true);
    for key in ["admin", "firmware", "gmode"] {
        machine[key] = false.into();
        assert!(!cfg.game_key_enabled(&machine));
        machine[key] = true.into();
    }
    machine["dellG"] = false.into();
    cfg.hotkeys = false;
    assert!(!cfg.game_key_enabled(&machine));
}
