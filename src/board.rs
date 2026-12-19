use crate::model::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
unsafe extern "C" {
    fn init_board(disks: i32);
    fn close_board();
    fn read_board(op: i32, i: i32, name: *mut u8) -> i32;
    fn write_board(op: i32, i: i32, val: i32) -> i32;
    fn paint(id: u32, data: *const u8, count: i32, br: i32, fx: i32, tempo: i32) -> i32;
    fn perf(disk: *mut f64, gpu: *mut f64);
    fn perf_extra(kind: i32, values: *mut f64) -> i32;
    fn audio_peak() -> i32;
    fn sample_rgb(x: i32, y: i32) -> i32;
    fn system_info(a: *mut f64);
    fn model_info(model: *mut u16, cpu: *mut u16);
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
pub struct Board {
    pub info: Value,
    pub maps: Vec<Layout>,
    pub fans: usize,
    pub modes: Vec<i32>,
    pub values: Values,
    pub ac: Option<bool>,
    pub original: Option<i32>,
    pub old_boost: Vec<i32>,
    pub last: Vec<u8>,
    pub last_light: Option<(u32, i32)>,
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
        unsafe { model_info(model.as_mut_ptr(), cpu.as_mut_ptr()) };
        let maps = layouts();
        let mut devs = vec![];
        for i in 0..read(1, 0) as usize {
            let (id, name) = field(2, i);
            devs.push(json!({"id":id as u32,"name":name,"api":read(3,i)}));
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
        let info = json!({"model":string(&model),"cpu":string(&cpu),"devices":devs,"modes":modes,"fans":fans,"sensors":sensors,"admin":read(4,0)>0,"firmware":read(0,0)==1,"gmode":read(8,0)==1,"tccMax":read(16,0),"offset":read(17,0),"startup":unsafe{autostart(-1)}==1,"maxrpm":(0..fans).map(|i|read(11,i)).collect::<Vec<_>>()});
        Self {
            info,
            maps,
            fans,
            modes,
            values: Values::new(),
            ac: None,
            original: None,
            old_boost: vec![],
            last: vec![],
            last_light: None,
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
        self.values = v;
        json!({"values":self.values,"ramTotal":a[2],"ac":self.ac,"power":read(7,0),"cpuBoost":unsafe{boost(0,0,0)},"tcc":read(18,0),"xmp":read(19,0),"conflicts":conflicts(true),"rgbConflicts":conflicts(false)})
    }
    pub fn mode(&mut self, n: i32) -> Res<()> {
        guard(true)?;
        if !(self.modes.contains(&n) || n == 171 && read(8, 0) == 1) {
            return Err("固件没有报告此模式".into());
        }
        let now = read(7, 0);
        if now < 0 || !(self.modes.contains(&now) || now == 171 && read(8, 0) == 1) {
            return Err("无法记录原电源模式，已取消".into());
        }
        if self.original.is_none() {
            self.old_boost = (0..self.fans).map(|i| read(12, i)).collect();
            if now == 0 && self.old_boost.iter().any(|n| !(0..=150).contains(n)) {
                return Err("无法保存原风扇增压".into());
            }
            self.original = Some(now);
        }
        if now != n {
            Self::set_mode(n)?;
        }
        self.last.clear();
        Ok(())
    }
    fn set_mode(n: i32) -> Res<()> {
        if n == 171 {
            write(1, 0, 1)?
        } else {
            if read(7, 0) == 171 {
                write(1, 0, 0)?
            }
            write(0, 0, n)?
        }
        for _ in 0..5 {
            if read(7, 0) == n {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(80))
        }
        Err("未能回读确认电源模式".into())
    }
    pub fn restore(&mut self) -> Res<()> {
        if let Some(n) = self.original {
            Self::set_mode(n)?;
            if n == 0 {
                for (i, &v) in self.old_boost.iter().enumerate() {
                    write(2, i, v)?;
                }
            }
            self.original = None;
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
            if self.last.get(i) != Some(&val) {
                write(2, i, val as i32)?;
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
        let br = if off {
            0
        } else if dim {
            l.brightness.min(l.dim)
        } else {
            l.brightness
        } as i32
            * 255
            / 100;
        let sent = unsafe {
            paint(
                l.device,
                data.as_ptr().cast(),
                data.len() as i32,
                if self.last_light == Some((l.device, br)) {
                    -1
                } else {
                    br
                },
                l.hardware as i32,
                l.zones[0].speed as i32,
            )
        };
        if sent <= 0 {
            return Err("未收到灯光接口成功响应，请检查设备连接或灯效支持".into());
        }
        self.last_light = Some((l.device, br));
        Ok(())
    }
}
