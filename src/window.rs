//! Native window chrome and the system material behind the transparent WebView.
use serde_json::Value;
use std::ffi::c_void;
use tao::{
    platform::windows::WindowExtWindows,
    window::{ResizeDirection, Window},
};
use windows_sys::Win32::Graphics::Dwm::*;

fn attribute(win: &Window, which: i32, value: u32) -> bool {
    // All attributes used here take a 32-bit BOOL, enum, or COLORREF.
    unsafe {
        DwmSetWindowAttribute(win.hwnd() as _, which as u32, (&raw const value).cast(), 4) >= 0
    }
}

unsafe extern "C" {
    fn glass_create(hwnd: *mut c_void) -> *mut c_void;
    fn glass_update(glass: *mut c_void, sigma: f32, opacity: f32) -> bool;
    fn glass_frame(
        glass: *mut c_void,
        shader: *const u8,
        len: usize,
        scale: f32,
        amount: f32,
        light: bool,
        motion: bool,
        test: bool,
    ) -> i32;
    fn glass_destroy(glass: *mut c_void);
}

#[derive(Clone, Copy)]
struct Request {
    dark: bool,
    blur: u8,
    motion: bool,
    test: bool,
}
/// Lives on the HWND's UI thread. The WebView is a child above this composition target.
pub struct Material {
    ptr: *mut c_void,
    request: Option<Request>,
    live: bool,
    moving: bool,
}
impl Material {
    pub fn new(win: &Window) -> Self {
        attribute(win, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND as u32);
        attribute(win, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE);
        let ptr = if attribute(win, DWMWA_USE_HOSTBACKDROPBRUSH, 1) {
            unsafe { glass_create(win.hwnd() as _) }
        } else {
            std::ptr::null_mut()
        };
        Self {
            ptr,
            request: None,
            live: false,
            moving: false,
        }
    }
    pub fn delay(&self) -> u64 {
        if self.request.is_none() {
            150
        } else if self.moving {
            16
        } else {
            42
        }
    }
    pub fn stop(&mut self, win: &Window) {
        if let Some(req) = self.request.take() {
            self.apply(win, req.dark, true, req.blur);
        }
        self.live = false;
        self.moving = false;
    }
    pub fn configure(
        &mut self,
        win: &Window,
        message: &Value,
        permitted: bool,
        test: bool,
    ) -> Option<Value> {
        let blur = message["blur"].as_u64().unwrap_or(40).min(100) as u8;
        let dark = message["dark"] == true;
        let enabled = message["enabled"] == true;
        if permitted && enabled && message["refraction"] == true && !self.ptr.is_null() {
            self.request = Some(Request {
                dark,
                blur,
                motion: message["motion"] != false,
                test,
            });
            return self.tick(win, true);
        }
        self.request = None;
        self.live = false;
        self.moving = false;
        let kind = self.apply(win, dark, enabled, blur);
        Some(serde_json::json!({"type":"material","kind":kind,"blur":blur}))
    }
    pub fn tick(&mut self, win: &Window, force: bool) -> Option<Value> {
        let req = self.request?;
        let shader = include_bytes!("../native/lens.hlsl");
        let status = unsafe {
            glass_frame(
                self.ptr,
                shader.as_ptr(),
                shader.len(),
                win.scale_factor() as f32,
                req.blur as f32 / 100.,
                !req.dark,
                req.motion,
                req.test,
            )
        };
        self.moving = status == 2;
        if !force && status >= 0 && (status > 0) == self.live {
            return None;
        }
        self.live = status > 0;
        let kind = if self.live {
            attribute(
                win,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                DWMWCP_DONOTROUND as u32,
            );
            "lens"
        } else {
            if status < 0 {
                self.request = None;
            }
            self.apply(win, req.dark, true, req.blur)
        };
        Some(
            serde_json::json!({"type":"material","kind":kind,"blur":req.blur,"failed":status<0,"code":status}),
        )
    }
    pub fn apply(&self, win: &Window, dark: bool, enabled: bool, blur: u8) -> &'static str {
        attribute(win, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND as u32);
        attribute(win, DWMWA_USE_IMMERSIVE_DARK_MODE, u32::from(dark));
        let level = if enabled {
            f32::from(blur.min(100)) / 100.0
        } else {
            0.0
        };
        // HostBackdrop already softens the desktop. Fade that layer in at the clear end.
        let sigma = level * level * 42.0 * win.scale_factor() as f32;
        if !self.ptr.is_null()
            && unsafe { glass_update(self.ptr, sigma, 1.0 - (1.0 - level).powi(3)) }
        {
            return if enabled { "live" } else { "solid" };
        }
        let acrylic = enabled && blur != 0;
        let kind = if acrylic {
            DWMSBT_TRANSIENTWINDOW
        } else {
            DWMSBT_NONE
        };
        if attribute(win, DWMWA_SYSTEMBACKDROP_TYPE, kind as u32) && acrylic {
            "system"
        } else if enabled && blur == 0 {
            "clear"
        } else {
            "solid"
        }
    }
}
impl Drop for Material {
    fn drop(&mut self) {
        unsafe { glass_destroy(self.ptr) };
    }
}

pub fn command(win: &Window, message: &Value) {
    match message["action"].as_str() {
        Some("minimize") => win.set_minimized(true),
        Some("maximize") => win.set_maximized(!win.is_maximized()),
        Some("drag") => {
            let _ = win.drag_window();
        }
        Some("resize") if !win.is_maximized() => {
            use ResizeDirection::*;
            let dir = match message["edge"].as_str() {
                Some("n") => North,
                Some("ne") => NorthEast,
                Some("e") => East,
                Some("se") => SouthEast,
                Some("s") => South,
                Some("sw") => SouthWest,
                Some("w") => West,
                Some("nw") => NorthWest,
                _ => return,
            };
            let _ = win.drag_resize_window(dir);
        }
        _ => {}
    }
}
