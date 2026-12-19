#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod board;
mod engine;
mod keyboard;
mod model;
mod widget;
mod window;
use base64::{Engine, engine::general_purpose::STANDARD};
use board::{Board, wide};
use model::{Config, WidgetStyle, rgb};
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
    fn game_key(on: i32) -> i32;
    fn game_route_test() -> i32;
    fn game_notice(text: *const u16, failed: i32);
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
    let lens_test = arg("--widget-glass-test");
    let island_test = arg("--widget-island-test");
    let widget_test = island_test || lens_test || arg("--widget-test");
    let check = arg("--smoke-test") || visual || widget_test;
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
        .with_title(if island_test {
            "LumaDeck Island Test"
        } else if lens_test {
            "LumaDeck Lens Test"
        } else if visual {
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
    let mut compact = widget::Widget::default();
    let mut widget_probe = Vec::<Value>::new();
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
    let worker = std::thread::spawn(move || {
        if !widget_test {
            return engine::worker(rx, proxy);
        }
        // No board is opened in this UI / hotkey registration diagnostic.
        while let Ok(m) = rx.recv() {
            if m["op"] == "ready" {
                let _=proxy.send_event(json!({"type":"init","info":{"model":"Dell G16 7630","cpu":"CPU","dellG":true,"sensors":[],"devices":[],"modes":[],"fans":0},"layouts":model::layouts(),"config":null}));
                let _=proxy.send_event(json!({"type":"sample","data":{"values":{"cpu":15,"gpu":32,"ram":60,"disk":8},"power":-1},"range":{}}));
            } else if m["op"] == "quit" {
                let _ = proxy.send_event(json!({"type":"exit"}));
                break;
            }
        }
    });
    let mut worker = Some(worker);
    let mut cfg = Config::default();
    let mut machine = Value::Null;
    let mut registered = false;
    let mut game_running = false;
    let mut last_game: Option<Instant> = None;
    let mut tray = Vec::<String>::new();
    let mut initialized = false;
    let mut last = Instant::now();
    let started = last;
    let mut restart = false;
    let mut switching_now = false;
    if widget_test && !lens_test && !island_test {
        unsafe {
            tray_start(win.hwnd() as _);
            let registered = game_key(1) != 0;
            game_key(0);
            widget_probe.push(json!({"registered":registered,"route":game_route_test()==1}));
            tray_finish();
        }
    }
    if !check {
        unsafe {
            tray_start(win.hwnd() as _);
            tray_icon(0, 0, 0, 0, wide("澄控 · LumaDeck").as_ptr());
        }
    }
    el.run(move |ev,_,flow|{
    *flow=ControlFlow::WaitUntil(Instant::now()+Duration::from_millis(if compact.busy(){12}else{glass.as_ref().map_or(150,window::Material::delay)}));
    let send=|v:Value|{let _=tx.send(v);};let show=|v:Value|{let _=view.evaluate_script(&format!("window.receive?.({v})"));};
    if matches!(ev,Event::MainEventsCleared) && compact.active() && !compact.busy()
        && let Some(g)=glass.as_mut() && let Some(reply)=g.tick(&win,false) { show(reply); }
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
                    Some("smoke") if island_test=>{let _=view.evaluate_script(include_str!("../tests/widget-island.js"));},
                    Some("stage") if island_test=>{
                        if m["name"]=="ready"{win.set_visible(true);compact.chrome(&win,true);}
                        let _=fs::write("island-stage.json",m.to_string());
                        if m["name"]=="finished" || m["name"]=="error"{send(json!({"op":"quit"}));}
                    },
                    Some("smoke") if lens_test=>{
                        let _=view.evaluate_script(include_str!("../tests/widget-glass.js"));
                    },
                    Some("stage") if lens_test=>{
                        if m["name"]=="ready"{win.set_visible(true);compact.chrome(&win,true);}
                        let _=fs::write("lens-stage.json",m.to_string());
                        if m["name"]=="finished"{send(json!({"op":"quit"}));}
                    },
                    Some("widgetProbe") if lens_test || island_test=>{},
                    Some("smoke") if widget_test=>{
                        widget_probe.push(json!({"width":win.inner_size().width,"height":win.inner_size().height,"css":m["width"],"customSelect":m["customSelect"]}));
                        let _=view.evaluate_script("action('minimize')");
                    },
                    Some("widgetProbe") if widget_test=>{
                        widget_probe.push(json!({"width":win.inner_size().width,"height":win.inner_size().height,"css":m["width"],"mini":m["mini"],"text":m["text"],"fits":m["fits"]}));
                        if m["mini"]==true{let _=view.evaluate_script("action('expandWidget')");}
                        else {let _=fs::write("widget-test.json",json!(widget_probe).to_string());send(json!({"op":"quit"}));}
                    },
                    Some("window") if (!check || widget_test) && (m["action"]=="widget" || m["action"]=="expand")=>{
                        let entering=m["action"]=="widget";
                        let style=if m["style"]=="island" {WidgetStyle::Island}else{WidgetStyle::Glass};
                        if compact.change(&win,entering,m["animate"]!=false,style){
                            if let Some(g)=glass.as_mut(){g.stop(&win);}
                            show(json!({"type":"widgetMotion","mini":entering}));
                            *flow=ControlFlow::WaitUntil(Instant::now());
                        }else if !compact.busy(){show(json!({"type":"widgetState","mini":compact.active(),"island":compact.island(),"pinned":compact.pinned}));}
                    },
                    Some("window") if m["action"]=="peek" && (!check || island_test)=>{
                        if compact.peek(&win,m["open"]==true,m["animate"]!=false){*flow=ControlFlow::WaitUntil(Instant::now());}
                    },
                    Some("window") if compact.active() && (!check || (lens_test || island_test) && m["action"]=="pin")=>{
                        if !compact.busy(){match m["action"].as_str(){
                            Some("drag")=>{window::command(&win,m);compact.moved(&win);},
                            Some("pin")=>{compact.toggle_pin(&win);show(json!({"type":"widgetPin","pinned":compact.pinned}));},
                            Some("minimize")=>win.set_minimized(true),_=>{}
                        }}
                    },
                    Some("smoke") if visual=>{
                        win.set_visible(true);
                        let _=view.evaluate_script(include_str!("../tests/desktop.js"));
                    },
                    Some("stage") if visual=>{let _=fs::write("visual-stage.json",m.to_string());if m["name"]=="finished"{send(json!({"op":"quit"}));}},
                    Some("smoke") if check=>{let _=fs::write("lumadeck-smoke.json",m.to_string());send(json!({"op":"quit"}));},
                    Some("smoke"|"stage")=>{},
                    Some("ready")=>send(m.clone()),
                    Some("gameKey"|"hotkey")=>{},
                    Some("retryGameKey") if !check=>{
                        let enabled=cfg.game_key_enabled(&machine);
                        registered=enabled && unsafe{game_key(1)}!=0;
                        show(json!({"type":"gameKeyStatus","registered":registered,"enabled":enabled}));
                    },
                    Some("material")=>{
                        let permitted=compact.active() && !compact.island() && !compact.busy() && (lens_test || (!check && cfg.widget_refraction));
                        if let Some(g) = glass.as_mut() && let Some(reply)=g.configure(&win,m,permitted,lens_test) {
                            if compact.island() && !compact.busy(){compact.chrome(&win,true);}
                            show(reply);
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
                let kind=v["type"].clone();
                let tag=kind.as_str().unwrap_or("");
                if tag=="permissionReady" && !check {
                    let target = unsafe { elevated() } == 0;
                    let result = unsafe { switch_user_mode(win.hwnd() as _,target as i32) };
                    if result==0 {switching_now=true;send(json!({"op":"quit"}));}
                    else {show(json!({"type":"error","text":if result==1223 {"已取消授权，仍为普通权限。"} else {"切换未完成，已保留当前窗口。请检查 Windows 资源管理器是否正在运行。"}}));}
                    return;
                }
                if tag=="error" { switching_now=false; }
                if tag=="init"||tag=="saved"{
                    if tag=="init" {machine=v["info"].clone();}
                    let previous=cfg.game_key_enabled(&machine);
                    if let Ok(c)=serde_json::from_value::<Config>(v["config"].clone()){
                        if !check && c.hotkeys!=cfg.hotkeys{let n=unsafe{keys(c.hotkeys as i32)};if n>0{show(json!({"type":"error","text":format!("有 {n} 个快捷键已被其他程序占用")}))}}
                        cfg=c;
                    }
                    let enabled=cfg.game_key_enabled(&machine);
                    if !check && (tag=="init" || previous!=enabled || enabled && !registered) {
                        registered=unsafe{game_key(enabled as i32)}!=0 && enabled;
                        last_game=None;
                    }
                    v["gKeyRegistered"]=json!(registered);
                    v["gKeyEnabled"]=json!(enabled);
                    if tag=="init"{
                        initialized=true;
                        maximized=win.is_maximized();
                        show(json!({"type":"windowState","maximized":maximized}));
                        if !check && (!startup || !cfg.start_hidden){win.set_visible(true)}
                    }
                }
                if !check && tag=="state" && game_running!=(v["gActive"]==true){
                    game_running=v["gActive"]==true;
                    let msg=if game_running {"G 模式已开启"} else {"G 模式已关闭，已确认散热档位"};
                    unsafe {game_notice(wide(msg).as_ptr(),0)};
                    show(json!({"type":"gameNotice","text":msg,"failed":false}));
                }
                if !check && tag=="gameNotice" && let Some(msg)=v["text"].as_str(){
                    unsafe{game_notice(wide(msg).as_ptr(),1)};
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
        Event::MainEventsCleared if compact.busy()=>{
            match compact.step(&win){
                Some(widget::Transition::Peek(open))=>show(json!({"type":"islandState","open":open})),
                Some(_)=>show(json!({"type":"widgetState","mini":compact.active(),"island":compact.island(),"pinned":compact.pinned})),
                None=>{}
            }
        },
        Event::MainEventsCleared if last.elapsed()>Duration::from_millis(120)=>{
            last=Instant::now();if switching_now{return;}
            if check{if started.elapsed()>Duration::from_secs(if lens_test{35}else{20}){*flow=ControlFlow::Exit;}}else{
                let code=unsafe{tray_next()};match code{
                    1000..=1999=>{win.set_visible(true);win.set_minimized(false);win.set_focus();if compact.active(){if let Some(g)=glass.as_mut(){g.stop(&win);}compact.change(&win,false,false,WidgetStyle::Glass);show(json!({"type":"widgetMotion","mini":false}));}
                    if code>1000{show(json!({"type":"select","id":tray.get((code-1001)as usize)}))}},
                    2000.. =>send(json!({"op":"reset","id":if code>2000{tray.get((code-2001)as usize)}else{None}})),
                    10=>send(json!({"op":"pause"})),12=>send(json!({"op":"stop"})),13=>send(json!({"op":"quit"})),126=>{if registered && last_game.is_none_or(|t| t.elapsed()>=Duration::from_millis(750)) {last_game=Some(Instant::now());send(json!({"op":"gameKey"}));}},100..=127=>send(json!({"op":"hotkey","n":code-100})),_=>{}
                }
            }
        },
        Event::LoopDestroyed=>{drop(glass.take());if !check{unsafe{game_key(0);keys(0);tray_finish()}}
 if let Some(t)=worker.take() && (t.is_finished()||!check){let _=t.join();}
 if restart{unsafe{windows_sys::Win32::Foundation::CloseHandle(lock as _)};let _=std::process::Command::new(std::env::current_exe().unwrap()).spawn();}},_=>{}
    }
 })
}
