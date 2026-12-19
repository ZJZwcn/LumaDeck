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
    fn glass_destroy(glass: *mut c_void);
}

/// Lives on the HWND's UI thread. The WebView is a child above this composition target.
pub struct Material(*mut c_void);
impl Material {
    pub fn new(win: &Window) -> Self {
        attribute(win, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND as u32);
        attribute(win, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE);
        let ptr = if attribute(win, DWMWA_USE_HOSTBACKDROPBRUSH, 1) {
            unsafe { glass_create(win.hwnd() as _) }
        } else {
            std::ptr::null_mut()
        };
        Self(ptr)
    }
    pub fn apply(&self, win: &Window, dark: bool, enabled: bool, blur: u8) -> &'static str {
        attribute(win, DWMWA_USE_IMMERSIVE_DARK_MODE, u32::from(dark));
        let level = if enabled {
            f32::from(blur.min(100)) / 100.0
        } else {
            0.0
        };
        // HostBackdrop already softens the desktop. Fade that layer in at the clear end.
        let sigma = level * level * 42.0 * win.scale_factor() as f32;
        if !self.0.is_null() && unsafe { glass_update(self.0, sigma, 1.0 - (1.0 - level).powi(3)) }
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
        unsafe { glass_destroy(self.0) };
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
