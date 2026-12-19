use crate::model::{Config, Key, Layout, Light};
use serde_json::{Value, json};

pub const ELC: u32 = 0x187c_0551;
const AUX: u32 = 0x0d62_3740;
const CHERRY: u32 = 0x0d62_ccbc;
const PLATFORM_ONE: i32 = 0x0e0b01;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Keyboard {
    Other,
    PerKey,
    Single,
    Unknown,
}

pub fn is_7630(model: &str) -> bool {
    let upper = model.to_ascii_uppercase();
    let parts: Vec<_> = upper
        .split([' ', '-', '_'])
        .filter(|w| !w.is_empty())
        .collect();
    matches!(parts.as_slice(), ["DELL", "G16", "7630"] | ["G16", "7630"])
}

fn whole_layout() -> Layout {
    Layout {
        model: "Dell G16 7630".into(),
        device: ELC,
        name: "整键背光".into(),
        width: 1,
        keys: vec![Key {
            id: 0,
            name: "整键".into(),
            flags: 0,
            pos: 0,
            vk: 0,
        }],
    }
}

fn whole_effect(effect: &str) -> &str {
    match effect {
        "wave" => "spectrum",
        "key" => "static",
        "stars" | "grid" | "radial" => "breath",
        other => other,
    }
}

impl Keyboard {
    pub fn detect(g16: bool, devices: &[Value], elc: Option<i32>) -> Self {
        if !g16 {
            return Self::Other;
        }
        let has = |id: u32, api: u8| devices.iter().any(|d| d["id"] == id && d["api"] == api);
        let cherry = has(CHERRY, 5);
        let single = has(ELC, 4) && elc == Some(PLATFORM_ONE);
        match (single, cherry, has(AUX, 5)) {
            (true, false, true) => Self::Single,
            (false, true, false) => Self::PerKey,
            _ => Self::Unknown,
        }
    }
    pub fn description(self) -> Value {
        match self {
            Self::Single => json!({"kind":"single","device":ELC,"zones":1,"layout":whole_layout()}),
            Self::Unknown => json!({"kind":"unknown"}),
            Self::PerKey => json!({"kind":"perKey","device":CHERRY}),
            Self::Other => Value::Null,
        }
    }
    pub fn restricted(self, device: u32) -> bool {
        self != Self::Other && matches!(device, ELC | AUX | CHERRY)
    }
    // Translate 0.1.4's borrowed map only in memory. A user save remains explicit.
    pub fn migrate(self, cfg: &mut Config) {
        if self != Self::Single {
            return;
        }
        for p in &mut cfg.profiles {
            let Some(l) = &mut p.light else { continue };
            if !matches!(l.device, AUX | ELC | CHERRY) || l.zones.is_empty() {
                continue;
            }
            let i = l.zones.iter().rposition(|z| z.ids.is_empty()).unwrap_or(0);
            let mut zone = l.zones[i].clone();
            zone.ids.clear();
            zone.effect = whole_effect(&zone.effect).to_owned();
            l.zones = vec![zone];
            l.device = ELC;
            l.layout = 9999;
            l.custom = Some(whole_layout());
            l.indicators = false;
            l.hardware = -1;
        }
    }
    pub fn check(self, l: &Light) -> Result<(), String> {
        if !self.restricted(l.device) {
            return Ok(());
        }
        match self {
            Self::Single
                if l.device == ELC
                    && l.layout == 9999
                    && l.hardware == -1
                    && !l.indicators
                    && l.zones.len() == 1
                    && l.zones[0].ids.is_empty()
                    && whole_effect(&l.zones[0].effect) == l.zones[0].effect
                    && l.custom.as_ref() == Some(&whole_layout()) =>
            {
                Ok(())
            }
            Self::PerKey if l.device == CHERRY => Ok(()),
            Self::Single => Err("本机只支持整键背光。请重新保存整键方案。".into()),
            _ => Err("键盘与当前方案不匹配，请重新检测键盘。".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Inputs;
    #[test]
    fn only_matching_g16_controller_claims_single_zone() {
        let mut devices = vec![json!({"id":AUX,"api":5}), json!({"id":ELC,"api":4})];
        assert!(is_7630("Dell G16 7630"));
        assert!(!is_7630("G16 7620"));
        assert_eq!(
            Keyboard::detect(false, &devices, Some(PLATFORM_ONE)),
            Keyboard::Other
        );
        for reply in [None, Some(-1), Some(0x0e0b04), Some(0x0e0501)] {
            assert_eq!(Keyboard::detect(true, &devices, reply), Keyboard::Unknown);
        }
        assert_eq!(
            Keyboard::detect(true, &devices, Some(PLATFORM_ONE)),
            Keyboard::Single
        );
        devices[0]["id"] = json!(CHERRY);
        assert_eq!(
            Keyboard::detect(true, &devices, Some(PLATFORM_ONE)),
            Keyboard::Unknown
        );
        assert_eq!(Keyboard::detect(true, &devices, None), Keyboard::PerKey);
    }
    #[test]
    fn legacy_key_selection_becomes_one_rgb_frame() {
        let mut cfg:Config=serde_json::from_value(json!({"interval":1500,"profiles":[{"name":"日常","light":{"device":AUX,"layout":9999,"zones":[{"ids":[43],"effect":"breath","a":"#62b6ff","b":"#002233","speed":37,"sensor":"cpu","low":15,"high":85}],"brightness":75,"dim":18,"gamma":false,"indicators":true,"hardware":3,"white":[255,255,255]},"curves":[],"power":171,"apps":"","source":"any","priority":false,"foreground":true,"shortcut":0}]})).unwrap();
        let kb = Keyboard::Single;
        assert!(kb.check(cfg.profiles[0].light.as_ref().unwrap()).is_err());
        kb.migrate(&mut cfg);
        cfg.check().unwrap();
        assert_eq!(cfg.profiles[0].power, Some(171));
        let mut lamp = cfg.profiles[0].light.clone().unwrap();
        kb.check(&lamp).unwrap();
        assert_eq!(lamp.brightness, 75);
        assert_eq!(lamp.zones[0].speed, 37);
        assert_eq!(lamp.zones[0].effect, "breath");
        assert_eq!(
            lamp.render(lamp.resolve(&[]).unwrap(), &Inputs::default())
                .unwrap(),
            [[0, 98, 182, 255]]
        );
        kb.migrate(&mut cfg);
        assert_eq!(cfg.profiles[0].light.as_ref(), Some(&lamp));
        assert!(Keyboard::Unknown.check(&lamp).is_err());
        lamp.zones[0].ids.push(43);
        assert!(kb.check(&lamp).is_err());
        lamp.zones[0].ids.clear();
        lamp.zones[0].effect = "key".into();
        assert!(kb.check(&lamp).is_err());
        lamp.zones[0].effect = "static".into();
        lamp.custom.as_mut().unwrap().keys[0].id = 4;
        assert!(kb.check(&lamp).is_err());
    }
}

#[test]
fn single_effects_have_distinct_frames_and_restart_at_the_first_color() {
    use crate::model::Inputs;
    let mut lamp:Light=serde_json::from_value(json!({"device":ELC,"layout":9999,"custom":whole_layout(),"zones":[{"ids":[],"effect":"static","a":"#62b6ff","b":"#ff5522","speed":37,"sensor":"cpu","low":15,"high":85}],"brightness":75,"dim":18,"gamma":false,"indicators":false,"hardware":-1,"white":[255,255,255]})).unwrap();
    let duration = 1. / (0.07 + 37. / 80.);
    for effect in ["breath", "pulse", "morph", "spectrum", "off", "static"] {
        lamp.zones[0].effect = effect.into();
        Keyboard::Single.check(&lamp).unwrap();
        let at = |phase: f32| {
            lamp.render(
                lamp.resolve(&[]).unwrap(),
                &Inputs {
                    t: phase * duration,
                    ..Default::default()
                },
            )
            .unwrap()[0]
        };
        let a = [0, 98, 182, 255];
        let dark = [0; 4];
        match effect {
            "breath" => {
                assert_eq!(at(0.), a);
                assert_eq!(at(0.5), dark);
                assert!((120..=135).contains(&at(0.25)[3]));
            }
            "pulse" => {
                assert_eq!(at(0.2), a);
                assert_eq!(at(0.8), dark);
            }
            "morph" => {
                assert_eq!(at(0.), a);
                assert_eq!(at(0.5), [0, 255, 85, 34]);
            }
            "spectrum" => assert_ne!(at(0.), at(0.6)),
            "off" => assert_eq!(at(0.7), dark),
            _ => assert_eq!([at(0.), at(0.8)], [a, a]),
        }
    }
}
