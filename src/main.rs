#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod board;
mod engine;
mod keyboard;
mod model;
mod window;
use base64::{Engine, engine::general_purpose::STANDARD};
use board::{Board, wide};
use model::{Config, rgb};
use serde_json::{Value, json};
use std::{
    fs, ptr,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::{WindowBuilderExtWindows, WindowExtWindows},
    window::WindowBuilder,
};
use windows_sys::Win32::{
    Foundation::{ERROR_ALREADY_EXISTS, GetLastError},
    System::Threading::CreateMutexW,
};
use wry::{WebContext, WebViewBuilder};
unsafe extern "C" {
    fn tray_start(hwnd: *mut std::ffi::c_void);
    fn tray_finish();
    fn tray_next() -> i32;
    fn tray_icon(id: i32, value: i32, color: i32, invert: i32, tip: *const u16);
    fn keys(on: i32) -> i32;
    fn switch_user_mode(hwnd: *mut std::ffi::c_void, admin: i32) -> u32;
    fn elevated() -> i32;
}
fn html() -> String {
    let css = include_str!("../ui/style.css");
    let js = include_str!("../ui/app.js")
        .replace(
            "../assets/prism.webp",
            &format!(
                "data:image/webp;base64,{}",
                STANDARD.encode(include_bytes!("../assets/prism.webp"))
            ),
        )
        .replace(
            "../assets/mark.png",
            &format!(
                "data:image/png;base64,{}",
                STANDARD.encode(include_bytes!("../assets/mark.png"))
            ),
        );
    include_str!("../ui/index.html")
        .replace("style.css\" />", "style.css\">")
        .replace(
            "<link rel=\"stylesheet\" href=\"style.css\">",
            &format!("<style>{css}</style>"),
        )
        .replace(
            "<script src=\"icons.js\"></script>",
            &format!("<script>{}</script>", include_str!("../ui/icons.js")),
        )
        .replace(
            "<script src=\"material.js\"></script>",
            &format!("<script>{}</script>", include_str!("../ui/material.js")),
        )
        .replace(
            "<script src=\"app.js\"></script>",
            &format!("<script>{js}</script>"),
        )
}
#[test]
fn inline_assets() {
    let doc = html();
    assert!(doc.contains("<style>"));
    assert!(!doc.contains("src=\"app.js"));
    assert!(!doc.contains("src=\"material.js"));
    assert_eq!(doc.matches("</script>").count(), 3);
    assert!(!doc.contains("../assets/"));
    assert!(doc.contains("data:image/webp;base64,"));
    assert!(doc.contains("<script>const icons="));
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    let arg = |s: &str| args.iter().any(|a| a == s);
    if arg("--check") {
        let mut b = Board::open(false);
        b.sample();
        std::thread::sleep(Duration::from_millis(1200));
        let sample = b.sample();
        let _ = fs::write(
            "lumadeck-check.json",
            json!({"info":b.info,"sample":sample,"layoutCount":b.maps.len()}).to_string(),
        );
        return;
    }
    if arg("--fixture") {
        let _ = fs::write(
            "layouts.json",
            serde_json::to_vec(&model::layouts()).unwrap(),
        );
        return;
    }
    let startup = arg("--startup");
    let visual = arg("--visual-test");
    let check = arg("--smoke-test") || visual;
    let switching = arg("--switch-admin") || arg("--switch-normal");
    if switching && (check || startup || arg("--switch-admin") != (unsafe { elevated() } != 0)) {
        return;
    }
    // A new process has to wait until the previous worker and its tray have exited.
    // A standard user may not be able to open the elevated instance's mutex.
    let deadline = Instant::now() + Duration::from_secs(15);
    let lock = loop {
        let handle = unsafe {
            CreateMutexW(
                ptr::null(),
                0,
                wide(if check {
                    "Local\\LumaDeck.Check"
                } else {
                    "Local\\LumaDeck.Control"
                })
                .as_ptr(),
            )
        };
        if !handle.is_null() {
            if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
                break handle as isize;
            }
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(handle);
            }
        }
        if !switching || Instant::now() >= deadline {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let el = EventLoopBuilder::<Value>::with_user_event().build();
    let proxy = el.create_proxy();
    let ui = el.create_proxy();
    let win = WindowBuilder::new()
        .with_title(if visual {
            "LumaDeck Material Test"
        } else {
            "澄控 · LumaDeck"
        })
        .with_inner_size(LogicalSize::new(1190., 790.))
        .with_min_inner_size(LogicalSize::new(850., 600.))
        // Leave the whole client area to Composition, including the initial WebView bounds.
        .with_no_redirection_bitmap(true)
        .with_decorations(false)
        .with_transparent(true)
        .with_visible(false)
        .build(&el)
        .unwrap();
    let mut glass = Some(window::Material::new(&win));
    let mut maximized = false;
    let mut ctx = WebContext::new(Some(engine::folder().join(if check {
        "Smoke"
    } else if unsafe { elevated() } != 0 {
        // A WebView2 profile may still be open while its previous host exits.
        // Never reuse a running browser across Windows integrity levels.
        "BrowserAdmin"
    } else {
        "Browser"
    })));
    let view = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_transparent(true)
        .with_html(html())
        .with_navigation_handler(|s| s == "about:blank" || s.starts_with("data:text/html"))
        .with_ipc_handler(move |req| {
            if req.body().len() < 2_000_000
                && let Ok(m) = serde_json::from_str::<Value>(req.body())
            {
                let _ = ui.send_event(json!({"fromUi":m}));
            }
        })
        .build(&win)
        .expect("需要 Microsoft Edge WebView2 运行时");
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || engine::worker(rx, proxy));
    let mut worker = Some(worker);
    let mut cfg = Config::default();
    let mut tray = Vec::<String>::new();
    let mut initialized = false;
    let mut last = Instant::now();
    let started = last;
    let mut restart = false;
    let mut switching_now = false;
    if !check {
        unsafe {
            tray_start(win.hwnd() as _);
            tray_icon(0, 0, 0, 0, wide("澄控 · LumaDeck").as_ptr());
        }
    }
    el.run(move |ev,_,flow|{
    *flow=ControlFlow::WaitUntil(Instant::now()+Duration::from_millis(150));
    let send=|v:Value|{let _=tx.send(v);};let show=|v:Value|{let _=view.evaluate_script(&format!("window.receive?.({v})"));};
    match ev{
        Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>{
            if cfg.minimize {win.set_visible(false)} else if initialized && !check {show(json!({"type":"closeRequested"}))} else {send(json!({"op":"quit"}))}
        },
        Event::WindowEvent{event:WindowEvent::Resized(_),..} if initialized && !win.is_minimized()=>{
            if win.is_maximized()!=maximized {
                maximized=win.is_maximized();
                show(json!({"type":"windowState","maximized":maximized}));
            }
        },
        Event::UserEvent(mut v)=>{
            if let Some(m)=v.get("fromUi"){
                if switching_now { return; }
                match m["op"].as_str(){
                    Some("smoke") if visual=>{
                        win.set_visible(true);
                        let _=view.evaluate_script(include_str!("../tests/desktop.js"));
                    },
                    Some("stage") if visual=>{let _=fs::write("visual-stage.json",m.to_string());if m["name"]=="finished"{send(json!({"op":"quit"}));}},
                    Some("smoke") if check=>{let _=fs::write("lumadeck-smoke.json",m.to_string());send(json!({"op":"quit"}));},
                    Some("smoke"|"stage")=>{},
                    Some("ready")=>send(m.clone()),
                    Some("material")=>{
                        let blur = m["blur"].as_u64().unwrap_or(40).min(100) as u8;
                        if let Some(glass) = glass.as_ref() {
                            let material = glass.apply(&win, m["dark"]==true, m["enabled"]==true, blur);
                            show(json!({"type":"material","kind":material,"blur":blur}));
                        }
                    },
                    _ if check=>{},
                    Some("window")=>window::command(&win,m),
                    Some("close")=>if cfg.minimize {win.set_visible(false)} else {show(json!({"type":"closeRequested"}))},
                    Some("hide")=>win.set_visible(false),Some("quit")=>send(json!({"op":"quit"})),
                    Some("project"|"upstream"|"updates")=>{let url=match m["op"].as_str(){Some("upstream")=>"https://github.com/T-Troll/alien-tools",Some("updates")=>"https://github.com/ZJZwcn/LumaDeck/releases",_=>"https://github.com/ZJZwcn/LumaDeck"};let _=std::process::Command::new("explorer.exe").arg(url).spawn();},
                    _=>send(m.clone())
                }
            }else{
                if check && v["type"]=="init" { v["diagnostic"] = json!(true); }
                let tag=v["type"].as_str().unwrap_or("");
                if tag=="permissionReady" && !check {
                    let target = unsafe { elevated() } == 0;
                    let result = unsafe { switch_user_mode(win.hwnd() as _,target as i32) };
                    if result==0 {switching_now=true;send(json!({"op":"quit"}));}
                    else {show(json!({"type":"error","text":if result==1223 {"已取消授权，仍为普通权限。"} else {"切换未完成，已保留当前窗口。请检查 Windows 资源管理器是否正在运行。"}}));}
                    return;
                }
                if tag=="error" { switching_now=false; }
                if tag=="init"||tag=="saved"{
                    if let Ok(c)=serde_json::from_value::<Config>(v["config"].clone()){
                        if !check && c.hotkeys!=cfg.hotkeys{let n=unsafe{keys(c.hotkeys as i32)};if n>0{show(json!({"type":"error","text":format!("有 {n} 个快捷键已被其他程序占用")}))}}
                        cfg=c;
                    }
                    if tag=="init"{
                        initialized=true;
                        maximized=win.is_maximized();
                        show(json!({"type":"windowState","maximized":maximized}));
                        if !check && (!startup || !cfg.start_hidden){win.set_visible(true)}
                    }
                }
                if v["type"]=="sample" && !check{
                    let ids:Vec<String>=cfg.prefs.iter().filter(|(k,p)|p.tray&&!p.hidden&&v["data"]["values"][k].is_number()).map(|(k,_)|k.clone()).collect();
                    for i in ids.len()..tray.len(){unsafe{tray_icon(i as i32+1,0,0,0,ptr::null())}}
                    for(i,id)in ids.iter().enumerate(){let p=&cfg.prefs[id];let x=v["data"]["values"][id].as_f64().unwrap_or(0.);let alarm=p.alarm && if p.below{x<p.threshold}else{x>=p.threshold};let [r,g,b]=if alarm{[255,88,78]}else{rgb(&p.color).unwrap_or([80,216,238])};let color=i32::from_le_bytes([r,g,b,0]);let name=if p.alias.is_empty(){id}else{&p.alias};let range=&v["range"][id];let tip=wide(&format!("{name}  当前 {x:.0}   最低 {}   最高 {}",range[0],range[1]));unsafe{tray_icon(i as i32+1,x.round()as i32,color,p.invert as i32,tip.as_ptr())}}
                    tray=ids;
                }
                if tag=="restart"{restart=true;send(json!({"op":"quit"}));}
                if tag=="error" && !check { win.set_visible(true); }
 if tag=="exit"{*flow=ControlFlow::Exit;}else if initialized{show(v);}
            }
        },
        Event::MainEventsCleared if last.elapsed()>Duration::from_millis(120)=>{
            last=Instant::now();if switching_now{return;}
            if check{if started.elapsed()>Duration::from_secs(20){*flow=ControlFlow::Exit;}}else{
                let code=unsafe{tray_next()};match code{
                    1000..=1999=>{win.set_visible(true);win.set_minimized(false);win.set_focus();if code>1000{show(json!({"type":"select","id":tray.get((code-1001)as usize)}))}},
                    2000.. =>send(json!({"op":"reset","id":if code>2000{tray.get((code-2001)as usize)}else{None}})),
                    10=>send(json!({"op":"pause"})),12=>send(json!({"op":"stop"})),13=>send(json!({"op":"quit"})),100..=127=>send(json!({"op":"hotkey","n":code-100})),_=>{}
                }
            }
        },
        Event::LoopDestroyed=>{drop(glass.take());if !check{unsafe{keys(0);tray_finish()}}
 if let Some(t)=worker.take() && (t.is_finished()||!check){let _=t.join();}
 if restart{unsafe{windows_sys::Win32::Foundation::CloseHandle(lock as _)};let _=std::process::Command::new(std::env::current_exe().unwrap()).spawn();}},_=>{}
    }
 })
}
