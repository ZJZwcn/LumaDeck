//! Reuse the main HWND and WebView so monitoring and the user's draft survive the transition.
use std::time::Instant;
use tao::{dpi::LogicalSize, platform::windows::WindowExtWindows, window::Window};
use windows_sys::Win32::{
    Foundation::RECT,
    Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow},
    UI::WindowsAndMessaging::*,
};

#[derive(Default)]
pub struct Widget {
    normal: Option<(WINDOWPLACEMENT, RECT)>,
    dock: Option<RECT>,
    motion: Option<(Instant, RECT, RECT, bool)>,
    chrome: Option<i32>,
    pub pinned: bool,
}
fn interpolate(start: RECT, end: RECT, progress: f64) -> RECT {
    let t = progress.clamp(0., 1.);
    let eased = t * t * t * (10. + t * (-15. + 6. * t));
    let mix = |a: i32, b: i32| a + ((b - a) as f64 * eased).round() as i32;
    RECT {
        left: mix(start.left, end.left),
        right: mix(start.right, end.right),
        top: mix(start.top, end.top),
        bottom: mix(start.bottom, end.bottom),
    }
}
fn dock_rect(work: RECT, scale: f64, last: Option<RECT>) -> RECT {
    let px = |v: f64| (scale * v).round() as i32;
    let w = px(338.).min(work.right - work.left);
    let h = px(178.).min(work.bottom - work.top);
    let left = last
        .map_or(work.right - w - px(20.), |r| r.left)
        .clamp(work.left, work.right - w);
    let top = last
        .map_or(work.top + px(26.), |r| r.top)
        .clamp(work.top, work.bottom - h);
    RECT {
        left,
        top,
        right: left + w,
        bottom: top + h,
    }
}
impl Widget {
    // A frameless Tao window still advertises a resizable caption to DWM and
    // desktop border managers. Only keep that frame on the expanded console.
    pub fn chrome(&mut self, win: &Window, compact: bool) {
        let hwnd = win.hwnd() as _;
        let mask = (WS_CAPTION | WS_THICKFRAME | WS_POPUP) as i32;
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_STYLE);
            let bits = if compact {
                self.chrome.get_or_insert(style & mask);
                WS_POPUP as i32
            } else if let Some(saved) = self.chrome.take() {
                saved
            } else {
                return;
            };
            let next = (style & !mask) | bits;
            if style != next {
                let visible = IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0;
                if visible {
                    ShowWindow(hwnd, SW_HIDE);
                }
                SetWindowLongW(hwnd, GWL_STYLE, next & !(WS_VISIBLE as i32));
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    (if visible { SWP_SHOWWINDOW } else { 0 })
                        | SWP_NOZORDER
                        | SWP_NOACTIVATE
                        | SWP_NOOWNERZORDER
                        | SWP_FRAMECHANGED
                        | SWP_NOMOVE
                        | SWP_NOSIZE,
                );
            }
        }
    }
    fn pin(win: &Window, pinned: bool) -> bool {
        let after = if pinned { HWND_TOPMOST } else { HWND_NOTOPMOST };
        unsafe {
            SetWindowPos(
                win.hwnd() as _,
                after,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            ) != 0
        }
    }
    pub fn toggle_pin(&mut self, win: &Window) {
        if Self::pin(win, !self.pinned) {
            self.pinned = !self.pinned;
        }
    }
    pub fn active(&self) -> bool {
        self.normal.is_some()
    }
    pub fn busy(&self) -> bool {
        self.motion.is_some()
    }
    pub fn change(&mut self, win: &Window, compact: bool, animate: bool) -> bool {
        if self.busy() || compact == self.active() {
            return false;
        }
        let hwnd = win.hwnd() as _;
        let mut frame = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut frame) } == 0 {
            return false;
        }
        let target = if compact {
            let mut place = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            let mut monitor = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            unsafe {
                if GetWindowPlacement(hwnd, &mut place) == 0
                    || GetMonitorInfoW(
                        MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
                        &mut monitor,
                    ) == 0
                {
                    return false;
                }
            }
            self.normal = Some((place, frame));
            if win.is_maximized() {
                win.set_maximized(false);
            }
            win.set_min_inner_size(Some(LogicalSize::new(200., 110.)));
            Self::pin(win, self.pinned);
            let mut target = dock_rect(monitor.rcWork, win.scale_factor(), self.dock);
            // Account for invisible resize borders on an undecorated Win32 window.
            let outer = win.outer_size();
            let inner = win.inner_size();
            target.left -= outer.width.saturating_sub(inner.width) as i32;
            target.bottom += outer.height.saturating_sub(inner.height) as i32;
            target
        } else {
            self.dock = Some(frame);
            Self::pin(win, false);
            self.chrome(win, false);
            self.normal.unwrap().1
        };
        self.motion = Some((Instant::now(), frame, target, animate));
        true
    }
    pub fn step(&mut self, win: &Window, entering: bool) -> bool {
        let Some((started, from, to, animate)) = self.motion else {
            return false;
        };
        let t = if animate {
            started.elapsed().as_secs_f64() / 0.31
        } else {
            1.
        };
        let r = interpolate(from, to, t);
        unsafe {
            SetWindowPos(
                win.hwnd() as _,
                std::ptr::null_mut(),
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
        if t < 1. {
            return false;
        }
        self.motion = None;
        if entering {
            self.chrome(win, true);
        }
        if !entering && let Some((normal, _)) = self.normal.take() {
            win.set_min_inner_size(Some(LogicalSize::new(850., 600.)));
            unsafe {
                SetWindowPlacement(win.hwnd() as _, &normal);
            }
        }
        true
    }
}
#[test]
fn scaled_widget_stays_on_monitor_and_animation_reaches_both_endpoints() {
    let work = RECT {
        left: -1920,
        top: -100,
        right: 0,
        bottom: 980,
    };
    let r = dock_rect(
        work,
        1.5,
        Some(RECT {
            left: 8000,
            top: -900,
            ..Default::default()
        }),
    );
    assert_eq!(
        (r.top, r.right, r.right - r.left, r.bottom - r.top),
        (-100, 0, 507, 267)
    );
    assert_eq!(interpolate(work, r, 0.).left, work.left);
    assert_eq!(interpolate(work, r, 1.25).bottom, r.bottom);
    assert!(interpolate(work, r, 0.5).left > work.left);
}
