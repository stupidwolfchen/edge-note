use std::ffi::{c_char, c_void, CString};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;

use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::{sel, ClassType};
use objc2_app_kit::{
    NSFloatingWindowLevel, NSPanel, NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use tauri::{LogicalPosition, LogicalSize, WebviewWindow};

pub fn init_platform_env() {
    // Reserved for macOS GUI environment setup if needed.
}

pub fn open_external_url(url: &str) -> Result<Child, String> {
    Command::new("open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("open url: {e}"))
}

/// Promotes a Tauri `NSWindow` into our lightweight `EdgeNotePanel` (`NSPanel` subclass)
/// so macOS floating, full-screen Space auxiliary, and non-activating behaviors work reliably.
unsafe fn ensure_nspanel(ptr: *mut NSWindow, floating: bool) {
    extern "C-unwind" fn can_become_key_window(_this: &AnyObject, _sel: Sel) -> Bool {
        Bool::YES
    }

    extern "C-unwind" fn can_become_main_window(_this: &AnyObject, _sel: Sel) -> Bool {
        Bool::NO
    }

    static PANEL_CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
    let panel_cls = *PANEL_CLASS.get_or_init(|| {
        if let Some(existing) = AnyClass::get(c"EdgeNotePanel") {
            return existing;
        }
        let mut builder = ClassBuilder::new(c"EdgeNotePanel", NSPanel::class())
            .expect("register EdgeNotePanel subclass");
        builder.add_method(
            sel!(canBecomeKeyWindow),
            can_become_key_window as extern "C-unwind" fn(_, _) -> _,
        );
        builder.add_method(
            sel!(canBecomeMainWindow),
            can_become_main_window as extern "C-unwind" fn(_, _) -> _,
        );
        builder.register()
    });

    let obj = ptr as *mut AnyObject;
    let target_cls = panel_cls as *const AnyClass;
    if objc2::ffi::object_getClass(obj as *const AnyObject) != target_cls {
        objc2::ffi::object_setClass(obj, target_cls);
    }

    let panel: &NSPanel = &*(ptr as *const NSPanel);
    panel.setFloatingPanel(floating);
    panel.setHidesOnDeactivate(false);
}

unsafe fn apply_panel_style(ptr: *mut NSWindow, non_activating: bool) {
    ensure_nspanel(ptr, true);
    let ns_win: &NSWindow = &*ptr;
    let mut mask = ns_win.styleMask();
    // Only use NonactivatingPanel on passive surfaces (Ear Tab / tear-off Sticky).
    // Interactive text-input surfaces (open/pinned Drawer) must remain activating key
    // windows and stay below NSPopUpMenuWindowLevel (101) so macOS CJK IME candidate
    // popups always render cleanly above the window.
    if non_activating {
        mask.insert(NSWindowStyleMask::NonactivatingPanel);
    } else {
        mask.remove(NSWindowStyleMask::NonactivatingPanel);
    }
    ns_win.setStyleMask(mask);

    let panel: &NSPanel = &*(ptr as *const NSPanel);
    panel.setBecomesKeyOnlyIfNeeded(non_activating);

    ns_win.setHasShadow(false);
    ns_win.setHidesOnDeactivate(false);
    ns_win.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    // NSStatusWindowLevel (25) floats over full-screen Spaces while remaining strictly
    // below InputMethodKit IME candidate windows (level 101).
    ns_win.setLevel(if non_activating {
        NSStatusWindowLevel
    } else {
        NSFloatingWindowLevel
    });
}

/// Tunes a floating borderless window on macOS so it floats across Spaces and
/// alongside fullscreen apps without harsh OS drop shadows or focus theft.
pub fn configure_floating_window(window: &WebviewWindow, non_activating: bool) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(raw_ptr) = win.ns_window() else {
            return;
        };
        let ptr = raw_ptr as *mut NSWindow;
        if ptr.is_null() {
            return;
        }
        unsafe {
            apply_panel_style(ptr, non_activating);
            let ns_win: &NSWindow = &*ptr;
            ns_win.invalidateShadow();
            ns_win.displayIfNeeded();
            if non_activating && win.is_visible().unwrap_or(false) {
                if !ns_win.isOnActiveSpace() {
                    ns_win.orderOut(None);
                }
                ns_win.orderFrontRegardless();
            }
        }
    });
}

/// Atomically applies window geometry, panel activation mode, and visibility on the
/// macOS main thread, dropping stale queued updates via a monotonic frame epoch.
#[allow(clippy::too_many_arguments)]
pub fn apply_drawer_frame(
    window: &WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    non_activating: bool,
    focus: bool,
    epoch: u64,
    epoch_counter: &'static AtomicU64,
) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        if epoch_counter.load(Ordering::SeqCst) != epoch {
            return;
        }
        let mut applied_atomic = false;
        if let Ok(raw_ptr) = win.ns_window() {
            let ptr = raw_ptr as *mut NSWindow;
            if !ptr.is_null() {
                unsafe {
                    apply_panel_style(ptr, non_activating);
                    let ns_win: &NSWindow = &*ptr;
                    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
                    if let Ok(cur_pos) = win.outer_position() {
                        let cur_x = cur_pos.x as f64 / scale;
                        let cur_y = cur_pos.y as f64 / scale;
                        let mut frame = ns_win.frame();
                        // Cocoa origin is bottom-left; align top-left with logical (x, y).
                        let top_edge_cocoa = frame.origin.y + frame.size.height;
                        frame.origin.x += x - cur_x;
                        frame.origin.y = top_edge_cocoa - height - (y - cur_y);
                        frame.size.width = width;
                        frame.size.height = height;
                        ns_win.setFrame_display(frame, true);
                        applied_atomic = true;
                    }
                    if !applied_atomic {
                        let _ = win.set_size(LogicalSize::new(width, height));
                        let _ = win.set_position(LogicalPosition::new(x, y));
                    }
                    ns_win.invalidateShadow();
                    ns_win.displayIfNeeded();

                    if focus && !non_activating {
                        if !ns_win.isOnActiveSpace() {
                            ns_win.orderOut(None);
                        }
                        if let Some(cls) = AnyClass::get(c"NSApplication") {
                            let app_obj: *mut AnyObject = objc2::msg_send![cls, sharedApplication];
                            if !app_obj.is_null() {
                                let _: () =
                                    objc2::msg_send![app_obj, activateIgnoringOtherApps: true];
                            }
                        }
                        ns_win.makeKeyAndOrderFront(None);
                    } else {
                        if !ns_win.isOnActiveSpace() {
                            ns_win.orderOut(None);
                        }
                        ns_win.orderFrontRegardless();
                    }
                }
            }
        }
        if !applied_atomic {
            let _ = win.set_size(LogicalSize::new(width, height));
            let _ = win.set_position(LogicalPosition::new(x, y));
            let _ = win.show();
            if focus && !non_activating {
                let _ = win.set_focus();
            }
        }
    });
}

type CFTypeRef = *const c_void;
type CFDictionaryRef = *const c_void;
type CFStringRef = *const c_void;
type CFAllocatorRef = *const c_void;
type CFArrayRef = *const c_void;
type CFNumberRef = *const c_void;
type CFTypeID = usize;
type CGDirectDisplayID = u32;
type CGWindowListOption = u32;
type CGWindowID = u32;

const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: CGWindowListOption = 1 << 0;
const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: CGWindowListOption = 1 << 4;
const K_CG_NULL_WINDOW_ID: CGWindowID = 0;
const K_CF_NUMBER_SINT64_TYPE: i32 = 4;
const K_CF_NUMBER_FLOAT64_TYPE: i32 = 6;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGMainDisplayID() -> CGDirectDisplayID;
    fn CGDisplayPixelsWide(display: CGDirectDisplayID) -> usize;
    fn CGDisplayPixelsHigh(display: CGDirectDisplayID) -> usize;
    fn CGWindowListCopyWindowInfo(
        option: CGWindowListOption,
        relative_to_window: CGWindowID,
    ) -> CFArrayRef;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CFTypeRef);
    fn CFStringCreateWithCString(
        alloc: CFAllocatorRef,
        c_str: *const c_char,
        encoding: u32,
    ) -> CFStringRef;
    fn CFDictionaryGetValue(dict: CFDictionaryRef, key: *const c_void) -> *const c_void;
    fn CFGetTypeID(cf: CFTypeRef) -> CFTypeID;
    fn CFNumberGetTypeID() -> CFTypeID;
    fn CFNumberGetValue(number: CFNumberRef, the_type: i32, value_ptr: *mut c_void) -> u8;
    fn CFDictionaryGetTypeID() -> CFTypeID;
    fn CFArrayGetCount(the_array: CFArrayRef) -> isize;
    fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: isize) -> *const c_void;
}

unsafe fn dict_i64(dict: CFDictionaryRef, key_name: &str) -> Option<i64> {
    let Ok(c_key) = CString::new(key_name) else {
        return None;
    };
    let cf_key =
        CFStringCreateWithCString(std::ptr::null(), c_key.as_ptr(), K_CF_STRING_ENCODING_UTF8);
    if cf_key.is_null() {
        return None;
    }
    let val = CFDictionaryGetValue(dict, cf_key);
    let mut out: i64 = 0;
    let result = if !val.is_null()
        && CFGetTypeID(val) == CFNumberGetTypeID()
        && CFNumberGetValue(
            val,
            K_CF_NUMBER_SINT64_TYPE,
            (&mut out as *mut i64).cast::<c_void>(),
        ) != 0
    {
        Some(out)
    } else {
        None
    };
    CFRelease(cf_key);
    result
}

unsafe fn dict_f64(dict: CFDictionaryRef, key_name: &str) -> Option<f64> {
    let Ok(c_key) = CString::new(key_name) else {
        return None;
    };
    let cf_key =
        CFStringCreateWithCString(std::ptr::null(), c_key.as_ptr(), K_CF_STRING_ENCODING_UTF8);
    if cf_key.is_null() {
        return None;
    }
    let val = CFDictionaryGetValue(dict, cf_key);
    let mut out: f64 = 0.0;
    let result = if !val.is_null()
        && CFGetTypeID(val) == CFNumberGetTypeID()
        && CFNumberGetValue(
            val,
            K_CF_NUMBER_FLOAT64_TYPE,
            (&mut out as *mut f64).cast::<c_void>(),
        ) != 0
    {
        Some(out)
    } else {
        None
    };
    CFRelease(cf_key);
    result
}

/// Best-effort macOS check for another app occupying the full main display bounds
/// without requiring Screen Recording permission. Fails closed (`false`) on errors.
pub fn is_foreground_fullscreen() -> bool {
    unsafe {
        let display_id = CGMainDisplayID();
        let screen_w = CGDisplayPixelsWide(display_id) as f64;
        let screen_h = CGDisplayPixelsHigh(display_id) as f64;
        if screen_w < 200.0 || screen_h < 200.0 {
            return false;
        }
        let own_pid = std::process::id() as i64;
        let windows = CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            K_CG_NULL_WINDOW_ID,
        );
        if windows.is_null() {
            return false;
        }
        let key_bounds = CString::new("kCGWindowBounds").ok().map(|c| {
            CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8)
        });
        let mut found = false;
        let count = CFArrayGetCount(windows);
        for idx in 0..count {
            let entry = CFArrayGetValueAtIndex(windows, idx);
            if entry.is_null() || CFGetTypeID(entry) != CFDictionaryGetTypeID() {
                continue;
            }
            if dict_i64(entry, "kCGWindowLayer").unwrap_or(-1) != 0 {
                continue;
            }
            if dict_i64(entry, "kCGWindowOwnerPID").unwrap_or(own_pid) == own_pid {
                continue;
            }
            if dict_f64(entry, "kCGWindowAlpha").unwrap_or(1.0) <= 0.1 {
                continue;
            }
            let Some(cf_bounds_key) = key_bounds else {
                continue;
            };
            if cf_bounds_key.is_null() {
                continue;
            }
            let bounds_val = CFDictionaryGetValue(entry, cf_bounds_key);
            if bounds_val.is_null() || CFGetTypeID(bounds_val) != CFDictionaryGetTypeID() {
                continue;
            }
            let w = dict_f64(bounds_val, "Width").unwrap_or(0.0);
            let h = dict_f64(bounds_val, "Height").unwrap_or(0.0);
            let x = dict_f64(bounds_val, "X").unwrap_or(999.0);
            let y = dict_f64(bounds_val, "Y").unwrap_or(999.0);
            if x.abs() <= 2.0 && y.abs() <= 2.0 && w >= screen_w - 4.0 && h >= screen_h - 4.0 {
                found = true;
                break;
            }
        }
        if let Some(cf_bounds_key) = key_bounds.filter(|k| !k.is_null()) {
            CFRelease(cf_bounds_key);
        }
        CFRelease(windows);
        found
    }
}
