//! Reuse the main HWND and WebView so monitoring and the user's draft survive the transition.
use crate::model::WidgetStyle;
use std::time::Instant;
use tao::{dpi::LogicalSize, platform::windows::WindowExtWindows, window::Window};
use windows_sys::Win32::{
    Foundation::RECT,
    Graphics::Dwm::{
        DWMNCRP_DISABLED, DWMNCRP_USEWINDOWSTYLE, DWMWA_NCRENDERING_POLICY,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND, DwmSetWindowAttribute,
    },
    Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow},
    UI::WindowsAndMessaging::*,
};

#[derive(Default)]
pub struct Widget {
    normal: Option<(WINDOWPLACEMENT, RECT)>,
    dock: Option<RECT>,
    island_dock: Option<RECT>,
    island_anchor: Option<RECT>,
    style: WidgetStyle,
    expanded: bool,
    motion: Option<Motion>,
    chrome: Option<i32>,
    island_frame: Option<(bool, bool)>,
    pub pinned: bool,
}
struct Motion {
    start: Instant,
    from: RECT,
    to: RECT,
    duration: f64,
    target: Transition,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Transition {
    Minimize,
    Restore,
    Peek(bool),
}
fn current(win: &Window) -> Option<RECT> {
    let mut frame = RECT::default();
    (unsafe { GetWindowRect(win.hwnd() as _, &mut frame) } != 0).then_some(frame)
}
fn work_area(win: &Window) -> Option<RECT> {
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    (unsafe {
        GetMonitorInfoW(
            MonitorFromWindow(win.hwnd() as _, MONITOR_DEFAULTTONEAREST),
            &mut mi,
        )
    } != 0)
        .then_some(mi.rcWork)
}
// Keep an island's top centre fixed as its content grows. Near an edge, slide
// just enough to show the details. Its original location is restored on leave.
fn island_rect(
    work: RECT,
    scale: f64,
    anchor: Option<RECT>,
    expanded: bool,
    extra: (i32, i32),
) -> RECT {
    let px = |v: f64| (scale * v).round() as i32;
    let (width, height) = if expanded { (338., 178.) } else { (228., 48.) };
    let w = (px(width) + extra.0).min(work.right - work.left);
    let h = (px(height) + extra.1).min(work.bottom - work.top);
    // Round relative to the left edge, including on negative-coordinate displays.
    let base = anchor.unwrap_or(work);
    let center = base.left + (base.right - base.left) / 2;
    let left = (center - w / 2).clamp(work.left, work.right - w);
    let top = anchor
        .map_or(work.top + px(10.), |r| r.top)
        .clamp(work.top, work.bottom - h);
    RECT {
        left,
        top,
        right: left + w,
        bottom: top + h,
    }
}
fn margins(win: &Window) -> (i32, i32) {
    let outer = win.outer_size();
    let inner = win.inner_size();
    (
        outer.width.saturating_sub(inner.width) as i32,
        outer.height.saturating_sub(inner.height) as i32,
    )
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
        if self.style == WidgetStyle::Island {
            let policy = if compact {
                DWMNCRP_DISABLED
            } else {
                DWMNCRP_USEWINDOWSTYLE
            };
            // The system rounds and shadows the rectangular host, independently
            // of the WebView's capsule. Reapply after material changes, too.
            let corners = if compact {
                DWMWCP_DONOTROUND
            } else {
                DWMWCP_ROUND
            };
            for (key, value) in [
                (DWMWA_NCRENDERING_POLICY, policy),
                (DWMWA_WINDOW_CORNER_PREFERENCE, corners),
            ] {
                unsafe {
                    DwmSetWindowAttribute(hwnd, key as u32, (&raw const value).cast(), 4);
                }
            }
        }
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
    pub fn island(&self) -> bool {
        self.active() && self.style == WidgetStyle::Island
    }
    pub fn peeking(&self) -> bool {
        matches!(
            self.motion.as_ref().map(|m| m.target),
            Some(Transition::Peek(_))
        )
    }
    pub fn peek(&mut self, win: &Window, open: bool, animate: bool) -> bool {
        if !self.island() || self.busy() && !self.peeking() || self.expanded == open {
            return false;
        }
        let (Some(from), Some(work)) = (current(win), work_area(win)) else {
            return false;
        };
        if open && !self.peeking() {
            self.island_anchor = Some(from);
        }
        let to = island_rect(
            work,
            win.scale_factor(),
            self.island_anchor,
            open,
            margins(win),
        );
        self.expanded = open;
        self.motion = Some(Motion {
            start: Instant::now(),
            from,
            to,
            duration: if !animate {
                0.
            } else if open {
                0.235
            } else {
                0.195
            },
            target: Transition::Peek(open),
        });
        true
    }
    pub fn moved(&mut self, win: &Window) {
        if self.island() && self.expanded && !self.busy() {
            self.island_anchor = current(win);
        }
    }
    pub fn change(
        &mut self,
        win: &Window,
        compact: bool,
        animate: bool,
        style: WidgetStyle,
    ) -> bool {
        if (self.busy() && !self.peeking()) || compact == self.active() {
            return false;
        }
        let Some(frame) = current(win) else {
            return false;
        };
        let target = if compact {
            let Some(work) = work_area(win) else {
                return false;
            };
            let mut place = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            if unsafe { GetWindowPlacement(win.hwnd() as _, &mut place) } == 0 {
                return false;
            }
            self.normal = Some((place, frame));
            self.style = style;
            self.expanded = false;
            if win.is_maximized() {
                win.set_maximized(false);
            }
            win.set_min_inner_size(Some(LogicalSize::new(
                200.,
                if self.island() { 40. } else { 110. },
            )));
            Self::pin(win, self.pinned);
            // Tao otherwise reserves an invisible resize frame even for a popup.
            if self.island() {
                self.island_frame = Some((win.has_undecorated_shadow(), win.is_resizable()));
                win.set_undecorated_shadow(false);
                win.set_resizable(false);
                self.chrome(win, true);
            }
            let extra = margins(win);
            if self.island() {
                let dock = island_rect(work, win.scale_factor(), self.island_dock, false, extra);
                self.island_anchor = Some(dock);
                dock
            } else {
                let mut dock = dock_rect(work, win.scale_factor(), self.dock);
                dock.left -= extra.0;
                dock.bottom += extra.1;
                dock
            }
        } else {
            if self.island() {
                self.island_dock = if self.expanded || self.peeking() {
                    self.island_anchor
                } else {
                    Some(frame)
                };
            } else {
                self.dock = Some(RECT {
                    left: frame.left + margins(win).0,
                    ..frame
                });
            }
            Self::pin(win, false);
            self.chrome(win, false);
            if let Some((shadow, resizable)) = self.island_frame.take() {
                win.set_undecorated_shadow(shadow);
                win.set_resizable(resizable);
            }
            self.normal.unwrap().1
        };
        self.motion = Some(Motion {
            start: Instant::now(),
            from: frame,
            to: target,
            duration: if animate { 0.31 } else { 0. },
            target: if compact {
                Transition::Minimize
            } else {
                Transition::Restore
            },
        });
        true
    }
    pub fn step(&mut self, win: &Window) -> Option<Transition> {
        let m = self.motion.as_ref()?;
        let t = if m.duration > 0. {
            m.start.elapsed().as_secs_f64() / m.duration
        } else {
            1.
        };
        let r = interpolate(m.from, m.to, t);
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
            return None;
        }
        let target = m.target;
        self.motion = None;
        match target {
            Transition::Minimize => self.chrome(win, true),
            Transition::Restore => {
                if let Some((normal, _)) = self.normal.take() {
                    win.set_min_inner_size(Some(LogicalSize::new(850., 600.)));
                    unsafe {
                        SetWindowPlacement(win.hwnd() as _, &normal);
                    }
                }
            }
            Transition::Peek(_) => {}
        }
        Some(target)
    }
}
#[test]
fn island_keeps_anchor_and_fits_near_screen_edges() {
    let area = RECT {
        left: -1920,
        top: 32,
        right: 0,
        bottom: 1040,
    };
    for scale in [1., 1.25, 1.5, 2.] {
        let small = island_rect(area, scale, None, false, (18, 10));
        let big = island_rect(area, scale, Some(small), true, (18, 10));
        assert_eq!(small.top, big.top);
        assert!((big.left + big.right + 1920).abs() <= 1);
        let edge = RECT {
            left: -12,
            top: 998,
            right: 168,
            bottom: 1048,
        };
        let big = island_rect(area, scale, Some(edge), true, (18, 10));
        assert_eq!((big.right, big.bottom), (0, 1040));
        let restored = island_rect(area, scale, Some(small), false, (18, 10));
        assert_eq!((restored.left, restored.top), (small.left, small.top));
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
