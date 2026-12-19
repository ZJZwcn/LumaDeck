use crate::keyboard::Keyboard;
use crate::model::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
unsafe extern "C" {
    fn init_board(disks: i32);
    fn close_board();
    fn read_board(op: i32, i: i32, name: *mut u8) -> i32;
    fn write_board(op: i32, i: i32, val: i32) -> i32;
    fn paint_whole(r: u8, g: u8, b: u8, brightness: i32) -> i32;
    fn paint(id: u32, data: *const u8, count: i32, br: i32, fx: i32, tempo: i32) -> i32;
    fn perf(disk: *mut f64, gpu: *mut f64);
    fn perf_extra(kind: i32, values: *mut f64) -> i32;
    fn audio_peak() -> i32;
    fn sample_rgb(x: i32, y: i32) -> i32;
    fn system_info(a: *mut f64);
    fn model_info(model: *mut u16, cpu: *mut u16, vendor: *mut u16);
    fn process_list(buf: *mut u16, cap: i32, full: i32) -> i32;
    pub fn boost(write: i32, ac: i32, dc: i32) -> i32;
    pub fn idle_seconds() -> i32;
    pub fn autostart(op: i32) -> i32;
}
pub type Res<T> = Result<T, String>;
pub type Values = BTreeMap<String, f64>;
fn field(op: i32, i: usize) -> (i32, String) {
    let mut buf = [0u8; 256];
    let n = unsafe { read_board(op, i as i32, buf.as_mut_ptr()) };
    (
        n,
        String::from_utf8_lossy(&buf[..buf.iter().position(|&x| x == 0).unwrap_or(255)])
            .trim()
            .into(),
    )
}
pub fn read(op: i32, i: usize) -> i32 {
    field(op, i).0
}
fn write(op: i32, i: usize, val: i32) -> Res<()> {
    if unsafe { write_board(op, i as i32, val) } < 0 {
        Err("固件未接受指令，已中止调节".into())
    } else {
        Ok(())
    }
}
fn rpm_percent(rpm: f64, max: Option<f64>, reported: Option<f64>) -> Option<f64> {
    reported
        .filter(|v| (0.0..=100.0).contains(v) && (*v > 0.0 || rpm == 0.0))
        .or_else(|| {
            max.filter(|v| *v > 0.0)
                .map(|m| (rpm * 100.0 / m).round().min(100.0))
        })
}
#[test]
fn missing_fan_ratio_uses_reported_maximum() {
    assert_eq!(rpm_percent(2063., Some(4900.), None), Some(42.));
    assert_eq!(rpm_percent(3378., Some(4600.), Some(0.)), Some(73.));
    assert_eq!(rpm_percent(3300., Some(4600.), Some(67.)), Some(67.));
    assert_eq!(rpm_percent(3300., Some(0.), None), None);
}
fn verify_boost(
    fan: usize,
    target: i32,
    mut get: impl FnMut() -> i32,
    mut wait: impl FnMut(),
) -> Res<()> {
    let mut actual = get();
    for _ in 0..4 {
        if actual == target {
            return Ok(());
        }
        wait();
        actual = get();
    }
    if actual == target {
        return Ok(());
    }
    let reading = if actual < 0 {
        "无法读取".to_string()
    } else {
        format!("{actual}%")
    };
    Err(format!(
        "风扇 {} 目标增压 {target}%，固件回读{reading}，调节未确认",
        fan + 1
    ))
}
fn set_boost(fan: usize, target: i32) -> Res<()> {
    write(2, fan, target)?;
    verify_boost(
        fan,
        target,
        || read(12, fan),
        || std::thread::sleep(std::time::Duration::from_millis(80)),
    )
}
#[test]
fn fan_requires_readback_including_delayed_and_missing_values() {
    let mut readings = [0, -1, 40, 70].into_iter();
    assert!(verify_boost(1, 70, || readings.next().unwrap(), || {}).is_ok());
    assert!(
        verify_boost(0, 70, || 40, || {})
            .unwrap_err()
            .contains("40%")
    );
    assert!(verify_boost(0, 0, || -1, || {}).is_err());
}
pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn string(s: &[u16]) -> String {
    String::from_utf16_lossy(s)
        .trim_end_matches('\0')
        .trim()
        .into()
}
pub fn processes(full: bool) -> Res<(Vec<String>, String)> {
    let mut buf = vec![0; 524288];
    let n = unsafe { process_list(buf.as_mut_ptr(), buf.len() as i32, full as i32) };
    if n < 1 {
        return Err("无法确认其他控制程序的运行状态".into());
    }
    let mut focus = String::new();
    let mut list = vec![];
    for row in String::from_utf16_lossy(&buf[..n as usize])
        .to_lowercase()
        .lines()
    {
        if row.len() > 1 {
            if let Some(name) = row.strip_prefix('*') {
                focus = name.into()
            }
            list.push(row[1..].into());
        }
    }
    Ok((list, focus))
}
pub fn conflicts(fan: bool) -> Vec<String> {
    match processes(false) {
        Err(e) => vec![e],
        Ok((v, _)) => {
            let mut a: Vec<_> = v
                .into_iter()
                .filter(|p| {
                    matches!(
                        p.as_str(),
                        "awcc.exe"
                            | "awccservice.exe"
                            | "alienrgb-gui.exe"
                            | "alienfx-gui.exe"
                            | "alienrgb-cli.exe"
                    ) || (fan
                        && matches!(
                            p.as_str(),
                            "alienfan-gui.exe" | "alienfan-cli.exe" | "fancontrol.exe"
                        ))
                })
                .collect();
            a.sort();
            a.dedup();
            a
        }
    }
}
pub fn guard(fan: bool) -> Res<()> {
    let names = conflicts(fan);
    if !names.is_empty() {
        return Err(format!("请先退出其他控制程序：{}", names.join("、")));
    }
    if fan && read(0, 0) != 1 {
        return Err("请以管理员身份重新启动，或检查机型支持".into());
    }
    Ok(())
}
pub const G_MODE: i32 = 0xab;
fn is_dell_g(vendor: &str, model: &str) -> bool {
    let normalized = model.to_ascii_uppercase();
    let mut words = normalized.split([' ', '-', '_']).filter(|w| !w.is_empty());
    let first = words.next();
    let branded = first == Some("DELL");
    if !(vendor
        .split_whitespace()
        .next()
        .is_some_and(|w| w.eq_ignore_ascii_case("Dell"))
        || (vendor.is_empty() && branded))
    {
        return false;
    }
    let product = if branded { words.next() } else { first };
    matches!(product, Some("G3" | "G5" | "G7" | "G15" | "G16"))
}
#[test]
fn identify_g_series() {
    for model in [
        "Dell G16 7630",
        "Dell G15 Ryzen Edition",
        "G3 3590",
        "DELL-G5-15",
        "G7 17 7700",
    ] {
        assert!(is_dell_g("Dell Inc.", model));
    }
    for model in ["G160", "XPS 15", "Alienware m16", "Latitude G5", "G15X", ""] {
        assert!(!is_dell_g("Dell Inc.", model));
    }
    assert!(!is_dell_g("HP", "G15 7630"));
    assert!(is_dell_g("", "Dell G16 7630"));
}
pub struct Board {
    pub keyboard: Keyboard,
    pub info: Value,
    pub maps: Vec<Layout>,
    pub fans: usize,
    pub modes: Vec<i32>,
    pub values: Values,
    pub ac: Option<bool>,
    pub original: Option<i32>,
    pub g_active: bool,
    pub requested: Option<i32>,
    pub starting_rpm: Vec<Option<i32>>,
    pub old_boost: Vec<i32>,
    pub last: Vec<u8>,
    pub last_light: Option<(u32, i32)>,
    pub whole_rgb: Option<[u8; 3]>,
    pub temps: Vec<String>,
}
impl Drop for Board {
    fn drop(&mut self) {
        let _ = self.restore();
        unsafe { close_board() }
    }
}
impl Board {
    pub fn open(disks: bool) -> Self {
        unsafe { init_board(disks as i32) };
        let mut model = [0; 256];
        let mut cpu = [0; 256];
        let mut vendor = [0; 256];
        unsafe { model_info(model.as_mut_ptr(), cpu.as_mut_ptr(), vendor.as_mut_ptr()) };
        let dell_g = is_dell_g(&string(&vendor), &string(&model));
        let maps = layouts();
        let mut devs = vec![];
        let mut elc = None;
        let g16 = dell_g && crate::keyboard::is_7630(&string(&model));
        for i in 0..read(1, 0) as usize {
            let (id, name) = field(2, i);
            let api = read(3, i);
            if g16 && id as u32 == crate::keyboard::ELC && api == 4 {
                elc = Some(read(22, i));
            }
            devs.push(json!({"id":id as u32,"name":name,"api":api}));
        }
        let modes: Vec<_> = (0..read(5, 0).max(0) as usize)
            .map(|i| read(6, i))
            .collect();
        let fans = read(9, 0).max(0) as usize;
        let mut sensors = vec![];
        let mut temps = vec![];
        for i in 0..read(13, 0).max(0) as usize {
            let (sid, name) = field(14, i);
            let id = format!("temp:{sid}");
            temps.push(id.clone());
            sensors.push(json!({"id":id,"name":name,"type":sid>>8}));
        }
        let keyboard = Keyboard::detect(g16, &devs, elc);
        let info = json!({"keyboard":keyboard.description(),"model":string(&model),"dellG":dell_g,"cpu":string(&cpu),"devices":devs,"modes":modes,"fans":fans,"sensors":sensors,"admin":read(4,0)>0,"firmware":read(0,0)==1,"gmode":read(8,0)==1,"tccMax":read(16,0),"offset":read(17,0),"startup":unsafe{autostart(-1)}==1,"maxrpm":(0..fans).map(|i|read(11,i)).collect::<Vec<_>>()});
        Self {
            keyboard,
            info,
            maps,
            fans,
            modes,
            values: Values::new(),
            ac: None,
            original: None,
            g_active: false,
            requested: None,
            starting_rpm: vec![],
            old_boost: vec![],
            last: vec![],
            last_light: None,
            whole_rgb: None,
            temps,
        }
    }
    pub fn sample(&mut self) -> Value {
        let mut a = [-1.; 5];
        let (mut disk, mut gpu) = (-1., -1.);
        unsafe {
            system_info(a.as_mut_ptr());
            perf(&mut disk, &mut gpu)
        };
        let mut v = Values::new();
        self.ac = if a[3] >= 0. { Some(a[3] == 1.) } else { None };
        for (k, n) in [
            ("cpu", a[0]),
            ("ram", a[1]),
            ("battery", a[4]),
            ("disk", disk),
            ("gpu", gpu),
        ] {
            if n >= 0. {
                v.insert(k.into(), n.min(100.).round());
            }
        }
        for (idx, prefix) in ["thermal", "charge", "discharge", "esif", "watts"]
            .iter()
            .enumerate()
        {
            let mut raw = [f64::NAN; 64];
            let n = unsafe { perf_extra(idx as i32, raw.as_mut_ptr()) };
            for (i, &x) in raw.iter().take(n as usize).enumerate() {
                let y = match idx {
                    0 => x - 273.15,
                    1 | 2 => x / 1000.,
                    4 => x / 10.,
                    _ => x,
                };
                if (0.0..=if idx == 0 || idx == 3 { 125. } else { 1500. }).contains(&y) {
                    v.insert(format!("{prefix}:{i}"), (y * 10.).round() / 10.);
                }
            }
        }
        let fresh = read(20, 0) > 0;
        for (i, key) in self.temps.iter().enumerate() {
            if !fresh
                && !key
                    .strip_prefix("temp:")
                    .and_then(|x| x.parse::<usize>().ok())
                    .is_some_and(|sid| sid >> 8 == 1)
            {
                continue;
            }
            let n = read(15, i);
            if (1..=125).contains(&n) {
                v.insert(key.clone(), n as f64);
            }
        }
        for i in 0..self.fans {
            for (k, op) in [("rpm", 10), ("boost", 12), ("percent", 21)] {
                let n = read(op, i);
                if n >= 0 {
                    v.insert(format!("{k}:{i}"), n as f64);
                }
            }
        }
        // Several G16 controllers report RPM and max RPM but omit the ratio.
        for i in 0..self.fans {
            if let Some(rpm) = v.get(&format!("rpm:{i}")).copied()
                && let Some(percent) = rpm_percent(
                    rpm,
                    self.info["maxrpm"][i].as_f64(),
                    v.get(&format!("percent:{i}")).copied(),
                )
            {
                v.insert(format!("percent:{i}"), percent);
            }
        }
        self.values = v;
        json!({"values":self.values,"ramTotal":a[2],"ac":self.ac,"power":read(7,0),"cpuBoost":unsafe{boost(0,0,0)},"tcc":read(18,0),"xmp":read(19,0),"conflicts":conflicts(true),"rgbConflicts":conflicts(false)})
    }
    pub fn mode(&mut self, n: i32) -> Res<()> {
        guard(true)?;
        let now = read(7, 0);
        validate_switch(&self.modes, read(8, 0) == 1, self.ac, now, n, self.original)?;
        if self.original.is_none() {
            self.old_boost = (0..self.fans).map(|i| read(12, i)).collect();
            if now == 0 && self.old_boost.iter().any(|n| !(0..=150).contains(n)) {
                return Err("无法保存原风扇增压".into());
            }
            self.original = Some(now);
        }
        self.starting_rpm = (0..self.fans)
            .map(|i| {
                let v = read(10, i);
                (v >= 0).then_some(v)
            })
            .collect();
        if now != n {
            Self::set_mode(n)?;
        }
        self.requested = Some(n);
        self.g_active = n == G_MODE;
        self.last.clear();
        Ok(())
    }
    fn set_mode(n: i32) -> Res<()> {
        switch_and_confirm(
            n,
            || read(7, 0),
            |op, value| write(op, 0, value),
            || std::thread::sleep(std::time::Duration::from_millis(80)),
        )
    }
    pub fn restore(&mut self) -> Res<()> {
        if let Some(n) = self.original {
            if read(7, 0) != n {
                Self::set_mode(n)?;
            }
            if n == 0 {
                // Even if one fan fails, restore the other one before reporting the error.
                let mut failed = vec![];
                for (i, &v) in self.old_boost.iter().enumerate() {
                    if read(12, i) != v && set_boost(i, v).is_err() {
                        failed.push((i + 1).to_string());
                    }
                }
                if !failed.is_empty() {
                    return Err(format!(
                        "无法确认风扇 {} 恢复原增压，请重试停止控制",
                        failed.join("、")
                    ));
                }
            }
            self.starting_rpm.clear();
            self.requested = None;
            self.original = None;
            self.g_active = false;
            self.last.clear();
        }
        Ok(())
    }
    pub fn regulate(&mut self, curves: &[Curve], limits: &[u8]) -> Res<()> {
        let target = demand(curves, self.fans, &self.values)?;
        guard(true)?;
        if self.original.is_none() || read(7, 0) != 0 {
            return Err("手动模式已退出".into());
        }
        for (i, x) in target.into_iter().enumerate() {
            let val = (x as u32 * limits.get(i).copied().unwrap_or(100) as u32 / 100) as u8;
            if self.last.get(i) == Some(&val) {
                if read(12, i) != i32::from(val) {
                    return Err(format!(
                        "风扇 {} 增压已被更改或无法读取，已停止曲线调节",
                        i + 1
                    ));
                }
            } else {
                set_boost(i, i32::from(val))?;
                self.last.resize(self.fans, 255);
                self.last[i] = val;
            }
        }
        Ok(())
    }
    pub fn calibrate(&mut self, fan: usize, value: u8) -> Res<()> {
        guard(true)?;
        if fan >= self.fans
            || self.ac != Some(true)
            || self.original.is_none()
            || read(7, 0) != 0
            || !(100..=150).contains(&value)
        {
            return Err("校准条件已变化，正在退出手动模式".into());
        }
        write(2, fan, value as i32)
    }
    pub fn oc(&self, kind: &str, n: i32) -> Res<()> {
        guard(true)?;
        match kind {
            "tcc" if read(18, 0) > 0 && (60..=110).contains(&n) => {
                write(3, 0, n)?;
                if read(18, 0) != n {
                    return Err("未能回读确认温度上限".into());
                }
                Ok(())
            }
            "xmp" if read(19, 0) >= 0 => write(4, 0, n),
            _ => Err("固件未开放这个选项".into()),
        }
    }
    pub fn frame(&mut self, l: &Light, t: f32, dim: bool, off: bool) -> Res<()> {
        self.keyboard.check(l)?;
        let layout = l.resolve(&self.maps)?;
        let api = self.info["devices"]
            .as_array()
            .and_then(|list| list.iter().find(|d| d["id"] == l.device))
            .and_then(|d| d["api"].as_i64())
            .ok_or("该灯光设备未连接，请重新检测")?;
        if l.custom.is_some() {
            let max = match api {
                5 | 8 => 191,
                4 => 63,
                2 | 3 | 6 => 23,
                _ => 7,
            };
            if layout
                .keys
                .iter()
                .any(|k| k.id > max || (api == 4 && k.id == 4 && k.flags & 1 == 0))
            {
                return Err("包含不支持的灯号或受保护的电源灯".into());
            }
        }
        let has = |name: &str| l.zones.iter().any(|z| z.effect == name);
        let mut input = Inputs {
            values: Some(&self.values),
            t,
            ..Default::default()
        };
        if has("audio") {
            let n = unsafe { audio_peak() };
            if n >= 0 {
                input.peak = Some(n as f32 / 1000.)
            }
        }
        if has("screen") {
            for i in 0..8 {
                let mut sum = [0; 3];
                for y in [20, 50, 80] {
                    let color = unsafe { sample_rgb(i * 12 + 7, y) };
                    if color == -1 {
                        return Err("无法读取当前屏幕颜色".into());
                    }
                    for (j, v) in sum.iter_mut().enumerate() {
                        *v += ((color >> (8 * j)) & 255) as u8 / 3
                    }
                }
                input.screen.push(sum)
            }
            if self.keyboard == Keyboard::Single && l.device == crate::keyboard::ELC {
                let avg = std::array::from_fn(|channel| {
                    (input
                        .screen
                        .iter()
                        .map(|rgb| u16::from(rgb[channel]))
                        .sum::<u16>()
                        / input.screen.len() as u16) as u8
                });
                input.screen = vec![avg];
            }
        }
        if has("key") {
            input.down = layout
                .keys
                .iter()
                .filter(|k| k.vk > 0 && k.vk < 255 && unsafe { GetAsyncKeyState(k.vk as i32) } < 0)
                .map(|k| k.vk)
                .collect()
        }
        let data = l.render(layout, &input)?;
        let br = if off
            || (self.keyboard == Keyboard::Single && l.device == crate::keyboard::ELC && has("off"))
        {
            0
        } else if dim {
            l.brightness.min(l.dim)
        } else {
            l.brightness
        } as i32
            * 255
            / 100;
        let brightness = if self.last_light == Some((l.device, br)) {
            -1
        } else {
            br
        };
        let sent = if self.keyboard == Keyboard::Single && l.device == crate::keyboard::ELC {
            let [[0, r, g, b]] = data.as_slice() else {
                return Err("整键背光只允许一种颜色".into());
            };
            let color = [*r, *g, *b];
            if brightness < 0 && self.whole_rgb == Some(color) {
                return Ok(());
            }
            let result = unsafe { paint_whole(*r, *g, *b, brightness) };
            self.whole_rgb = (result > 0).then_some(color);
            result
        } else {
            self.whole_rgb = None;
            unsafe {
                paint(
                    l.device,
                    data.as_ptr().cast(),
                    data.len() as i32,
                    brightness,
                    l.hardware as i32,
                    l.zones[0].speed as i32,
                )
            }
        };
        if sent <= 0 {
            return Err("未收到灯光接口成功响应，请检查设备连接或灯效支持".into());
        }
        self.last_light = Some((l.device, br));
        Ok(())
    }
}

// Model branding does not imply firmware support. Only recorded, restorable modes can be taken over.
fn validate_switch(
    modes: &[i32],
    supported: bool,
    ac: Option<bool>,
    current: i32,
    requested: i32,
    original: Option<i32>,
) -> Res<()> {
    if requested == G_MODE {
        if !supported {
            return Err("固件没有提供 G 模式".into());
        }
        if ac != Some(true) {
            return Err("请接通电源后再开启 G 模式".into());
        }
    } else if !modes.contains(&requested) {
        return Err("固件没有报告此模式".into());
    }
    if current == G_MODE {
        if original.is_none() || !supported {
            return Err("G 模式已由其他方式开启，请先用原来的方式退出，再由澄控接管".into());
        }
    } else if current < 0 || !modes.contains(&current) {
        return Err("无法记录原电源模式，已取消".into());
    }
    Ok(())
}
fn switch_and_confirm(
    n: i32,
    mut read_power: impl FnMut() -> i32,
    mut set: impl FnMut(i32, i32) -> Res<()>,
    mut wait: impl FnMut(),
) -> Res<()> {
    if n == G_MODE {
        set(1, 1)?;
    } else {
        if read_power() == G_MODE {
            set(1, 0)?;
        }
        set(0, n)?;
    }
    for _ in 0..5 {
        if read_power() == n {
            return Ok(());
        }
        wait();
    }
    Err("未能回读确认电源模式".into())
}
#[test]
fn gmode_requires_supported_firmware_ac_and_restorable_state() {
    let can = |supported, ac, now, prior| {
        validate_switch(&[0, 161, G_MODE], supported, ac, now, G_MODE, prior).is_ok()
    };
    assert!(can(true, Some(true), 161, None));
    assert!(!can(false, Some(true), 161, None));
    assert!(!can(true, Some(false), 161, None));
    assert!(!can(true, None, 161, None));
    assert!(!can(true, Some(true), -1, None));
    assert!(!can(true, Some(true), G_MODE, None));
    assert!(can(true, Some(true), G_MODE, Some(161)));
}
#[test]
fn gmode_confirms_then_exits_before_restoring_firmware() {
    let mut calls = vec![];
    let mut set = |op, value| {
        calls.push((op, value));
        Ok(())
    };
    let mut reads = [-1, 161, G_MODE, G_MODE, 161].into_iter();
    let mut read = || reads.next().unwrap();
    switch_and_confirm(G_MODE, &mut read, &mut set, || {}).unwrap();
    switch_and_confirm(161, &mut read, &mut set, || {}).unwrap();
    assert_eq!(calls, [(1, 1), (1, 0), (0, 161)]);
    assert!(switch_and_confirm(G_MODE, || -1, |_, _| Ok(()), || {}).is_err());
}
