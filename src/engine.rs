use crate::{board::*, model::*};
use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    sync::mpsc::Receiver,
    time::{Duration, Instant},
};
use tao::event_loop::EventLoopProxy;
use windows_sys::Win32::Storage::FileSystem::{
    MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
};

pub fn folder() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA")).join("LumaDeck")
}
fn load(f: &str) -> Res<Config> {
    let p = folder().join(f);
    let bytes = fs::read(p).map_err(|_| "找不到保存的配置")?;
    let config: Config = serde_json::from_slice(&bytes).map_err(|_| "无法解析配置")?;
    config.check()?;
    Ok(config)
}
fn store(c: &Config) -> Res<()> {
    c.check()?;
    let base = folder();
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let path = base.join("config.json");
    let tmp = base.join("config.tmp");
    let bak = base.join("config.bak");
    let data = serde_json::to_vec_pretty(c).map_err(|e| e.to_string())?;
    fs::write(&tmp, &data).map_err(|e| e.to_string())?;
    load("config.tmp")?;
    if path.exists() && load("config.json").is_ok() {
        fs::copy(&path, bak).map_err(|e| e.to_string())?;
        load("config.bak")?;
    }
    if unsafe {
        MoveFileExW(
            wide(&tmp.to_string_lossy()).as_ptr(),
            wide(&path.to_string_lossy()).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}
struct Calibration {
    fan: usize,
    level: u8,
    best: u8,
    rpm: i32,
    readings: Vec<i32>,
    started: Instant,
}
impl Calibration {
    fn observe(&mut self, n: i32) -> bool {
        self.readings.push(n);
        if self.readings.len() < 3 {
            return false;
        }
        self.readings.sort();
        let rpm = self.readings[self.readings.len() / 2];
        if rpm <= self.rpm + 50 || self.level == 150 {
            if rpm > self.rpm + 50 {
                self.best = self.level;
                self.rpm = rpm
            }
            return true;
        }
        self.best = self.level;
        self.rpm = rpm;
        self.level += 5;
        self.readings.clear();
        false
    }
}
struct Session {
    calibration: Option<Calibration>,
    board: Board,
    config: Config,
    proxy: EventLoopProxy<Value>,
    start: Instant,
    poll: Instant,
    fx: Instant,
    paused: bool,
    auto: bool,
    applied: Option<usize>,
    light: Option<Light>,
    curves: Vec<Curve>,
    applied_limits: Vec<u8>,
    dim: bool,
    off: bool,
    frozen: bool,
    last_frame: Option<(bool, bool)>,
    light_frames: u64,
    last_guard: Instant,
    data: Value,
    range: std::collections::BTreeMap<String, [f64; 2]>,
}
impl Session {
    fn send(&self, v: Value) {
        let _ = self.proxy.send_event(v);
    }
    fn note(&self, s: &str) {
        self.send(json!({"type":"note","text":s}))
    }
    fn error(&self, s: &str) {
        self.send(json!({"type":"error","text":s}))
    }
    fn state(&self) {
        self.send(json!({"type":"state","auto":self.auto,"calibrating":self.calibration.is_some(),"applied":self.applied,"light":self.light.is_some(),"runningLight":self.light,"frames":self.light_frames,"manual":!self.curves.is_empty(),"gActive":self.board.g_active,"power":self.board.original.is_some(),"requested":self.board.requested,"baseline":self.board.starting_rpm,"targets":self.board.last,"paused":self.paused,"off":self.off,"dim":self.dim,"frozen":self.frozen}))
    }
    fn game_notice(&self, text: &str, failed: bool) {
        self.send(json!({"type":"gameNotice","text":text,"failed":failed}));
    }
    fn restore_cooling(&mut self) -> Res<()> {
        self.auto = false;
        self.applied = None;
        self.curves.clear();
        self.poll = Instant::now();
        let result = self.board.restore();
        self.state();
        result
    }
    fn game_key(&mut self) -> Res<()> {
        if self.calibration.is_some() {
            return Err("正在校准，请稍后再试。".into());
        }
        if !self.config.game_key_enabled(&self.board.info) {
            return Err("请启用 G 键并以管理员身份运行。".into());
        }
        guard(true)?;
        if self.board.g_active {
            return self.restore_cooling();
        }
        // A rejected precondition must not end a running fan curve.
        self.board.sample();
        if self.board.ac != Some(true) {
            return Err("请接通电源后再开启 G 模式。".into());
        }
        if self.board.original.is_none() && read(7, 0) == G_MODE {
            return Err("G 模式已由其他程序开启，请用原方式退出。".into());
        }
        if let Err(message) = self.fan(G_MODE as u8, &[]) {
            // A failed write may already have changed the firmware. Keep the light renderer alive.
            if self.board.original.is_some()
                && let Err(e) = self.restore_cooling()
            {
                return Err(format!("{message}。恢复失败：{e}"));
            }
            return Err(message);
        }
        self.applied = None;
        self.auto = false;
        self.state();
        Ok(())
    }
    fn status(&self) {
        self.send(json!({"type":"sample","data":self.data,"range":self.range,"frames":self.light_frames,"dimmed":self.last_frame.map(|s|s.0),"dark":self.last_frame.map(|s|s.1),"fxPaused":self.frozen || self.board.ac==Some(false) && self.config.pause_fx_dc}))
    }
    fn stop(&mut self) -> Res<()> {
        self.calibration = None;
        self.auto = false;
        self.applied = None;
        self.light = None;
        self.curves.clear();
        self.board.last_light = None;
        let result = self.board.restore();
        self.state();
        result
    }
    fn failure(&mut self, msg: String) {
        let extra = match self.stop() {
            Ok(_) => String::new(),
            Err(e) => format!("。恢复失败：{e}，请检查系统模式"),
        };
        self.error(&(msg + &extra))
    }
    fn light_error(&mut self, msg: String) {
        self.light = None;
        self.board.last_light = None;
        self.board.whole_rgb = None;
        self.last_frame = None;
        self.auto = false;
        self.applied = None;
        self.state();
        self.error(&format!("灯效已停止：{msg}"));
    }
    fn fan(&mut self, power: u8, curves: &[Curve]) -> Res<()> {
        guard(true)?;
        self.board.sample();
        if i32::from(power) != G_MODE && self.board.ac == Some(false) && self.config.pause_dc {
            return Err("已设置电池供电时暂停风扇控制".into());
        }
        if power == 0 {
            demand(curves, self.board.fans, &self.board.values)?;
        }
        self.board.mode(power as i32)?;
        self.curves.clear();
        if power == 0 {
            self.curves = curves.to_vec();
            self.applied_limits.clone_from(&self.config.max_boost);
            self.board.regulate(curves, &self.applied_limits)?;
        }
        self.poll = Instant::now();
        Ok(())
    }
    fn lights(&mut self, l: Light) -> Res<()> {
        guard(false)?;
        l.check()?;
        self.board.last_light = None;
        self.board.whole_rgb = None;
        self.last_frame = None;
        self.start = Instant::now();
        self.fx = self.start + Duration::from_millis(100);
        self.light_frames = 0;
        self.light = Some(l);
        self.off = false;
        self.dim = false;
        self.frozen = false;
        self.draw(true)
    }
    fn draw(&mut self, force: bool) -> Res<()> {
        let Some(l) = &self.light else { return Ok(()) };
        let dc = self.board.ac == Some(false);
        let dim = self.dim
            || dc && self.config.dim_dc
            || self.config.dim_idle > 0 && unsafe { idle_seconds() } >= self.config.dim_idle as i32;
        let off = self.off || dc && self.config.off_dc;
        let motion = l.hardware < 0
            && l.zones
                .iter()
                .any(|z| !matches!(z.effect.as_str(), "static" | "off"));
        if !force
            && self.last_frame == Some((dim, off))
            && (!motion || self.frozen || off || dc && self.config.pause_fx_dc)
        {
            return Ok(());
        }
        if self.last_guard.elapsed() >= Duration::from_secs(1) {
            guard(false)?;
            self.last_guard = Instant::now()
        }
        self.board
            .frame(l, self.start.elapsed().as_secs_f32(), dim, off)?;
        self.light_frames += 1;
        // Show the color accepted by the single-zone transport, including signal-driven effects.
        if let Some(rgb) = self.board.whole_rgb {
            self.send(json!({"type":"lightFrame","rgb":rgb,"frame":self.light_frames,"dimmed":dim,"dark":off}));
        }
        self.last_frame = Some((dim, off));
        Ok(())
    }
    fn activate(&mut self, i: usize) -> Res<()> {
        let p = self.config.profiles.get(i).ok_or("方案不存在")?.clone();
        if p.light.is_none() && p.power.is_none() {
            if self.board.g_active || (self.auto && i == 0) {
                self.board.restore()?;
                self.light = None;
                self.curves.clear();
                self.applied = Some(i);
                self.state();
                return Ok(());
            }
            return Err("请先为该方案选择灯光或电源设置".into());
        }
        if let Some(l) = &p.light {
            self.board.keyboard.check(l)?;
            guard(false)?;
        }
        if let Some(n) = p.power {
            self.fan(n, &p.curves)?
        } else {
            self.curves.clear();
            self.board.restore()?;
        }
        self.light = None;
        if let Some(l) = p.light {
            self.lights(l)?
        }
        self.applied = Some(i);
        self.note(&format!("已发送方案：{}", p.name));
        self.state();
        Ok(())
    }
    fn calibration_step(&mut self) -> Res<()> {
        if self.calibration.is_none() {
            return Ok(());
        }
        if self.board.ac != Some(true)
            || self.board.temps.is_empty()
            || self
                .board
                .temps
                .iter()
                .any(|id| self.board.values.get(id).is_none_or(|v| *v >= 85.0))
        {
            return Err("请接通电源，并在所有温度低于 85°C 且读数有效时校准".into());
        }
        let c = self.calibration.as_mut().unwrap();
        if c.started.elapsed() < Duration::from_secs(5) {
            return Ok(());
        }
        let rpm = read(10, c.fan);
        if rpm <= 0 {
            return Err("没有取得有效转速，校准已中止".into());
        }
        let level = c.level;
        if c.observe(rpm) {
            let (fan, best, rpm) = (c.fan, c.best, c.rpm);
            self.stop()?;
            self.send(json!({"type":"calibrated","fan":fan,"best":best,"rpm":rpm}));
        } else if c.level != level {
            self.board.calibrate(c.fan, c.level)?;
            c.started = Instant::now();
            self.note(&format!("校准中 · 正在测试增压 {}", level + 5));
        }
        Ok(())
    }
    fn tick(&mut self) -> Res<()> {
        let now = Instant::now();
        if now >= self.poll {
            self.data = self.board.sample();
            if !self.curves.is_empty() {
                self.data["targets"] = json!(self.board.last);
            }
            self.calibration_step()?;
            self.poll = now
                + Duration::from_millis(if self.calibration.is_some() {
                    1000
                } else if self.curves.is_empty() && !self.board.g_active {
                    self.config.interval.clamp(500, 10000)
                } else {
                    self.config.interval.clamp(500, 1500)
                });
            if !self.paused {
                for (k, v) in &self.board.values {
                    let r = self.range.entry(k.clone()).or_insert([*v, *v]);
                    r[0] = r[0].min(*v);
                    r[1] = r[1].max(*v)
                }
                self.status();
            }
            if self.board.original.is_some() {
                guard(true)?;
                if self.board.g_active && self.board.ac != Some(true) {
                    self.restore_cooling()?;
                    self.note("未检测到外接电源，已退出 G 模式并恢复原档位");
                } else if self.board.g_active && self.data["power"] != G_MODE {
                    return Err("G 模式状态已变化，正在交还控制".into());
                } else if self
                    .board
                    .requested
                    .is_some_and(|requested| self.data["power"] != requested)
                {
                    return Err("固件档位已改变或无法读取，已停止调节".into());
                } else if self.config.pause_dc && self.board.ac == Some(false) {
                    self.auto = false;
                    self.curves.clear();
                    self.board.restore()?;
                    self.state();
                    self.note("已转为电池供电，已恢复原电源模式")
                }
            }
            if self.auto {
                let (a, f) = processes(true)?;
                let i = self.config.choose(self.board.ac, &a, &f);
                if Some(i) != self.applied {
                    self.activate(i)?;
                }
            }
            if !self.curves.is_empty() {
                self.board.regulate(&self.curves, &self.applied_limits)?
            }
        }
        if now >= self.fx {
            self.fx = now + Duration::from_millis(100);
            if let Err(e) = self.draw(false) {
                self.light_error(e)
            }
        }
        Ok(())
    }
    fn hotkey(&mut self, k: usize) -> Res<()> {
        if !self.config.hotkeys {
            return Ok(());
        }
        match k {
            0..=9 => {
                let i = if k == 0 {
                    0
                } else {
                    self.config
                        .profiles
                        .iter()
                        .position(|p| p.shortcut == k as u8)
                        .unwrap_or(k)
                };
                self.auto = false;
                self.activate(i)?
            }
            10..=19 => {
                let n = *self.board.modes.get(k - 10).ok_or("没有对应的电源档位")?;
                let p = self
                    .config
                    .profiles
                    .get(self.config.active)
                    .ok_or("没有当前方案")?
                    .clone();
                self.auto = false;
                self.fan(n as u8, &p.curves)?;
                self.applied = None;
            }
            20 => {
                self.auto = !self.auto;
                self.poll = Instant::now()
            }
            21 => self.frozen = !self.frozen,
            22 => self.dim = !self.dim,
            23 => self.off = !self.off,
            24 | 25 => {
                if let Some(l) = &mut self.light {
                    l.brightness = if k == 24 {
                        l.brightness.saturating_add(10).min(100)
                    } else {
                        l.brightness.saturating_sub(10)
                    };
                    self.last_frame = None
                }
            }
            27 => {
                (self.dim, self.off) = match (self.dim, self.off) {
                    (_, true) => (false, false),
                    (true, false) => (false, true),
                    _ => (true, false),
                }
            }
            _ => {}
        }
        self.state();
        Ok(())
    }
    fn input(&mut self, m: Value) -> Res<()> {
        let op = m["op"].as_str().ok_or("指令缺失")?;
        let n = || {
            m["n"]
                .as_u64()
                .and_then(|v| u8::try_from(v).ok())
                .ok_or("数值超出范围")
        };
        if self.calibration.is_some() && !matches!(op, "stop" | "ready" | "reset") {
            return Err("校准进行中，请先停止校准".into());
        }
        match op {
            "ready" => {
                let mut cfg = load("config.json").or_else(|_| load("config.bak")).ok();
                if let Some(c) = &mut cfg {
                    self.board.keyboard.migrate(c);
                }
                self.send(json!({"type":"init","info":self.board.info,"layouts":self.board.maps,"config":cfg}));
                self.status();
                self.state()
            }
            "validate" => {
                let mut config: Config =
                    serde_json::from_value(m["config"].clone()).map_err(|_| "无法解析配置文件")?;
                self.board.keyboard.migrate(&mut config);
                config.check()?;
                config.hotkeys = false;
                config.g_key = Some(false);
                config.start_hidden = false;
                self.send(json!({"type":"validated","config":config}));
            }
            "save" => {
                let mut cfg: Config =
                    serde_json::from_value(m["config"].clone()).map_err(|_| "配置格式不完整")?;
                self.board.keyboard.migrate(&mut cfg);
                store(&cfg)?;
                self.auto = false;
                // A saved draft is not an applied profile. Keep active limits tied to the running curves.
                self.applied = None;
                self.config = cfg;
                self.state();
                self.send(json!({"type":"saved","config":self.config}));
            }
            "recover" => {
                let mut cfg = load("config.bak")?;
                self.board.keyboard.migrate(&mut cfg);
                store(&cfg)?;
                self.stop()?;
                self.config = cfg;
                self.send(json!({"type":"saved","config":self.config,"recover":true}));
            }
            "calibrate" => {
                let fan = n()? as usize;
                guard(true)?;
                self.stop()?;
                self.board.sample();
                if fan >= self.board.fans
                    || self.board.ac != Some(true)
                    || self.board.temps.is_empty()
                    || self
                        .board
                        .temps
                        .iter()
                        .any(|id| self.board.values.get(id).is_none_or(|v| *v >= 85.))
                {
                    return Err("需要接通电源并保持所有温度读数低于 85°C".into());
                }
                self.board.mode(0)?;
                if let Err(e) = self.board.calibrate(fan, 100) {
                    self.board.restore()?;
                    return Err(e);
                }
                self.calibration = Some(Calibration {
                    fan,
                    level: 100,
                    best: 100,
                    rpm: 0,
                    readings: vec![],
                    started: Instant::now(),
                });
                self.poll = Instant::now();
                self.note("开始校准，停止控制可随时退出")
            }
            "testLamp" => {
                let light: Light =
                    serde_json::from_value(m["light"].clone()).map_err(|_| "灯位格式错误")?;
                if self.board.keyboard.restricted(light.device)
                    && self.board.keyboard != crate::keyboard::Keyboard::PerKey
                {
                    return Err("当前键盘不支持单灯试色".into());
                }
                let map = light.custom.as_ref().ok_or("请先创建自定义映射")?;
                if map.keys.len() != 1
                    || light.zones.len() != 1
                    || light.zones[0].effect != "static"
                    || light.hardware >= 0
                    || light.brightness > 25
                {
                    return Err("试色只允许单灯低亮度常亮".into());
                }
                guard(false)?;
                self.auto = false;
                self.light = None;
                self.board.last_light = None;
                self.board.frame(&light, 0., false, false)?;
                self.note("已发送单灯试色。请核对实际亮起的位置，颜色可能保留。")
            }
            "apply" | "lights" | "fan" => {
                let p: Profile =
                    serde_json::from_value(m["profile"].clone()).map_err(|_| "方案格式不正确")?;
                self.auto = false;
                self.applied = None;
                if op == "apply" {
                    let i = n()? as usize;
                    if self.config.profiles.get(i).is_none() {
                        return Err("请先保存方案".into());
                    }
                    self.activate(i)?;
                }
                if op == "lights" {
                    self.lights(p.light.ok_or("请选择匹配的设备和布局")?)?;
                    self.note(
                        if self.board.ac == Some(false)
                            && self.config.pause_fx_dc
                            && self.light.as_ref().is_some_and(|l| {
                                l.zones
                                    .iter()
                                    .any(|z| !matches!(z.effect.as_str(), "static" | "off"))
                            })
                        {
                            "电池供电，动画已暂停。可在偏好设置中关闭暂停动画。"
                        } else {
                            "灯光指令已发送，请观察键盘效果"
                        },
                    )
                }
                if op == "fan" {
                    self.fan(p.power.ok_or("请选择电源模式")?, &p.curves)?;
                    self.note(if self.curves.is_empty() {
                        "已确认固件档位，请观察负载和转速变化"
                    } else {
                        "已确认各风扇增压，转速需要几秒钟才会变化"
                    })
                }
            }
            "auto" => {
                self.auto = !self.auto;
                self.applied = None;
                self.poll = Instant::now()
            }
            "restoreFans" => {
                self.restore_cooling()?;
                self.note("已恢复接管前的散热设置")
            }
            "stop" => {
                self.poll = Instant::now();
                self.stop()?;
                self.note("已停止发送灯效，已接管的风扇和电源已交还")
            }
            "pause" => {
                self.paused = !self.paused;
                self.poll = Instant::now()
            }
            "reset" => {
                if let Some(k) = m["id"].as_str() {
                    self.range.remove(k);
                } else {
                    self.range.clear()
                }
                self.poll = Instant::now()
            }
            "startup" => {
                let flag = m["enable"].as_bool().ok_or("无效选项")?;
                if unsafe { autostart(flag as i32) } < 0 {
                    return Err("设置开机启动失败".into());
                }
                self.send(json!({"type":"startup","value":flag}))
            }
            "boost" => {
                let a = n()? as i32;
                let d = m["dc"]
                    .as_i64()
                    .filter(|v| (0..=6).contains(v))
                    .ok_or("无效的电池策略")? as i32;
                if a > 6 || unsafe { boost(1, a, d) } < 0 || unsafe { boost(0, 0, 0) } != a * 10 + d
                {
                    return Err("Windows 未能确认睿频策略".into());
                }
                self.note("已回读确认 Windows 睿频策略");
                self.poll = Instant::now()
            }
            "tcc" | "xmp" => {
                self.board.oc(op, n()? as i32)?;
                self.note(if op == "xmp" {
                    "已提交给固件，可能需要重启后生效"
                } else {
                    "已确认处理器温度上限"
                });
                self.poll = Instant::now()
            }
            "hotkey" => self.hotkey(n()? as usize)?,
            "switchPermission" => {
                if self.auto
                    || self.light.is_some()
                    || self.board.original.is_some()
                    || !self.curves.is_empty()
                    || self.calibration.is_some()
                {
                    return Err("请先停止控制并恢复风扇，再切换权限。".into());
                }
                self.send(json!({"type":"permissionReady"}));
            }
            "rescan" => {
                self.stop()?;
                self.send(json!({"type":"restart"}));
            }
            _ => return Err("不支持这个操作".into()),
        }
        self.state();
        Ok(())
    }
}
pub fn worker(rx: Receiver<Value>, proxy: EventLoopProxy<Value>) {
    let mut config = load("config.json")
        .or_else(|_| load("config.bak"))
        .unwrap_or(Config {
            interval: 1500,
            ..Default::default()
        });
    let board = Board::open(config.disks);
    board.keyboard.migrate(&mut config);
    let now = Instant::now();
    let mut s = Session {
        calibration: None,
        board,
        config,
        proxy,
        start: now,
        poll: now,
        fx: now,
        paused: false,
        auto: false,
        applied: None,
        light: None,
        curves: vec![],
        applied_limits: vec![],
        dim: false,
        off: false,
        frozen: false,
        last_frame: None,
        light_frames: 0,
        last_guard: now,
        data: Value::Null,
        range: Default::default(),
    };
    loop {
        if let Err(e) = s.tick() {
            s.failure(e)
        }
        let next = if s.light.is_some() {
            s.fx.min(s.poll)
        } else {
            s.poll
        };
        match rx.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Ok(m) if m["op"] == "quit" => match s.stop() {
                Ok(()) => {
                    s.send(json!({"type":"exit"}));
                    break;
                }
                Err(e) => s.error(&format!("无法恢复风扇模式：{e}。请检查后重试退出")),
            },
            Ok(m) if m["op"] == "lights" && s.calibration.is_none() => {
                if let Err(e) = s.input(m) {
                    s.light_error(e)
                }
            }
            Ok(m) if m["op"] == "gameKey" => {
                if let Err(e) = s.game_key() {
                    s.game_notice(&e, true);
                }
            }
            Ok(m) => {
                let write = matches!(
                    m["op"].as_str(),
                    Some("fan" | "lights" | "apply" | "hotkey" | "calibrate")
                );
                if let Err(e) = s.input(m) {
                    if write && s.calibration.is_none() {
                        s.failure(e)
                    } else {
                        s.error(&e)
                    }
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            _ => {}
        }
    }
}

#[test]
fn calibration_ignores_spikes_and_stops_at_plateau() {
    let mut c = Calibration {
        fan: 0,
        level: 100,
        best: 100,
        rpm: 0,
        readings: vec![],
        started: Instant::now(),
    };
    for n in [4900, 9000, 4950, 4980, 4990] {
        assert!(!c.observe(n));
    }
    assert!(c.observe(5100));
    assert_eq!(c.best, 100);
    assert_eq!(c.rpm, 4950);
}
