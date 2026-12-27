use napi_derive::napi;
use std::collections::HashSet;

#[napi(object)]
pub struct NativeWin32Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[napi(object)]
pub struct NativeFoundWindow {
    pub hwnd: f64,
    pub pid: u32,
    pub title: String,
    pub class_name: String,
}

#[napi(object)]
pub struct NativeProcessInfo {
    pub pid: u32,
    pub parent_pid: u32,
    pub name: String,
    pub image_path: String,
    pub command_line: String,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{
        CloseHandle, BOOL, FALSE, HANDLE, HWND, INVALID_HANDLE_VALUE, LPARAM, RECT, TRUE,
    };
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
        DWMWA_EXTENDED_FRAME_BOUNDS, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        RedrawWindow, SetWindowRgn, RDW_ALLCHILDREN, RDW_FRAME, RDW_INVALIDATE,
    };
    use windows_sys::Win32::System::Diagnostics::Debug::ReadProcessMemory;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_VM_READ,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumChildWindows, EnumWindows, GetClassNameW, GetParent, GetWindow,
        GetWindowLongPtrW, GW_HWNDPREV, HWND_TOP, SWP_ASYNCWINDOWPOS, WS_EX_TOPMOST,
        GetWindowPlacement, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
        IsWindow, IsWindowVisible, IsZoomed, PostMessageW, SendMessageTimeoutW,
        SetForegroundWindow, SetParent, SetWindowLongPtrW, SetWindowPlacement, SetWindowPos,
        ShowWindow, GWLP_HWNDPARENT, GWL_EXSTYLE, GWL_STYLE, GW_OWNER, SC_RESTORE,
        SMTO_ABORTIFHUNG, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        SW_HIDE, SW_RESTORE, SW_SHOW, SW_SHOWNOACTIVATE, SW_SHOWNORMAL,
        WINDOWPLACEMENT, WM_CLOSE, WM_SYSCOMMAND, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
        WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_MAXIMIZE, WS_MINIMIZE, WS_OVERLAPPEDWINDOW,
        WS_POPUP, WS_THICKFRAME, WS_VISIBLE,
    };

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationProcess(
            process_handle: HANDLE,
            process_information_class: u32,
            process_information: *mut c_void,
            process_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    #[inline]
    fn to_hwnd(v: f64) -> HWND {
        if !v.is_finite() || v <= 0.0 {
            return null_mut();
        }
        (v as u64 as usize) as HWND
    }

    #[inline]
    fn from_hwnd(h: HWND) -> f64 {
        (h as usize) as f64
    }

    #[inline]
    fn utf16_slice_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }

    unsafe fn read_process_image_and_cmdline(pid: u32) -> (String, String) {
        let h_proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, pid);
        if h_proc.is_null() {
            return (String::new(), String::new());
        }

        let mut image_path = String::new();
        let mut img_buf = [0u16; 512];
        let mut img_len: u32 = img_buf.len() as u32;
        if QueryFullProcessImageNameW(h_proc, 0, img_buf.as_mut_ptr(), &mut img_len) != 0
            && img_len > 0
        {
            image_path = String::from_utf16_lossy(&img_buf[..img_len as usize]);
        }

        let mut command_line = String::new();

        // x64 ProcessBasicInformation (48 bytes): PebBaseAddress is at offset 8
        #[cfg(target_pointer_width = "64")]
        {
            let mut pbi = [0u8; 48];
            let mut ret_len: u32 = 0;
            let status = NtQueryInformationProcess(
                h_proc,
                0,
                pbi.as_mut_ptr() as *mut c_void,
                pbi.len() as u32,
                &mut ret_len,
            );
            if status == 0 {
                let peb_addr = u64::from_le_bytes(pbi[8..16].try_into().unwrap_or([0; 8]));
                if peb_addr != 0 {
                    let mut params_ptr_buf = [0u8; 8];
                    let mut bytes_read: usize = 0;
                    if ReadProcessMemory(
                        h_proc,
                        (peb_addr + 0x20) as *const c_void,
                        params_ptr_buf.as_mut_ptr() as *mut c_void,
                        8,
                        &mut bytes_read,
                    ) != 0
                    {
                        let params_addr = u64::from_le_bytes(params_ptr_buf);
                        if params_addr != 0 {
                            let mut ustr = [0u8; 16];
                            if ReadProcessMemory(
                                h_proc,
                                (params_addr + 0x70) as *const c_void,
                                ustr.as_mut_ptr() as *mut c_void,
                                16,
                                &mut bytes_read,
                            ) != 0
                            {
                                let byte_len = u16::from_le_bytes([ustr[0], ustr[1]]) as usize;
                                let cmd_ptr =
                                    u64::from_le_bytes(ustr[8..16].try_into().unwrap_or([0; 8]));
                                if byte_len > 0 && byte_len <= 32768 && cmd_ptr != 0 {
                                    let word_len = byte_len / 2;
                                    let mut cmd_words = vec![0u16; word_len];
                                    if ReadProcessMemory(
                                        h_proc,
                                        cmd_ptr as *const c_void,
                                        cmd_words.as_mut_ptr() as *mut c_void,
                                        word_len * 2,
                                        &mut bytes_read,
                                    ) != 0
                                    {
                                        command_line = utf16_slice_to_string(&cmd_words);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        CloseHandle(h_proc);
        (image_path, command_line)
    }

    pub fn list_processes_by_name(exe_name: &str) -> Vec<NativeProcessInfo> {
        let target_lower = exe_name.to_lowercase();
        let mut results = Vec::new();

        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap == INVALID_HANDLE_VALUE {
                return results;
            }

            let mut entry: PROCESSENTRY32W = zeroed();
            entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    let name = utf16_slice_to_string(&entry.szExeFile);
                    if name.to_lowercase() == target_lower {
                        let pid = entry.th32ProcessID;
                        let parent_pid = entry.th32ParentProcessID;
                        let (image_path, command_line) = read_process_image_and_cmdline(pid);
                        results.push(NativeProcessInfo {
                            pid,
                            parent_pid,
                            name,
                            image_path,
                            command_line,
                        });
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }

            CloseHandle(snap);
        }

        results
    }

    struct EnumSearchState {
        candidate_pids: HashSet<u32>,
        require_visible: bool,
        best: Option<NativeFoundWindow>,
    }

    unsafe extern "system" fn enum_chrome_zalo_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam as *mut EnumSearchState);

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if !state.candidate_pids.contains(&pid) {
            return TRUE;
        }
        if state.require_visible && IsWindowVisible(hwnd) == 0 {
            return TRUE;
        }

        let mut cls_buf = [0u16; 256];
        let cls_len = GetClassNameW(hwnd, cls_buf.as_mut_ptr(), cls_buf.len() as i32);
        if cls_len <= 0 {
            return TRUE;
        }
        let class_name = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
        if !class_name.starts_with("Chrome_WidgetWin") {
            return TRUE;
        }

        let mut title_buf = [0u16; 512];
        let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
        if title_len <= 0 {
            return TRUE;
        }
        let title = String::from_utf16_lossy(&title_buf[..title_len as usize]);
        let lower_title = title.to_lowercase();

        // Strictly reject Zalo internal helper windows ("Shared Worker", empty overlay, tiny splash)
        if lower_title.contains("shared worker")
            || lower_title.contains("worker")
            || !lower_title.contains("zalo")
        {
            return TRUE;
        }

        let mut rect: RECT = zeroed();
        GetWindowRect(hwnd, &mut rect);
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        // Reject Zalo's 352x84 tiny splash/toast windows; real Login & Chat windows are >= 380x380
        if width < 380 || height < 380 {
            return TRUE;
        }

        state.best = Some(NativeFoundWindow {
            hwnd: from_hwnd(hwnd),
            pid,
            title,
            class_name,
        });
        FALSE
    }

    pub fn find_chrome_window_by_pids(
        candidate_pids: Vec<u32>,
        require_visible: bool,
        search_parent_hwnd: f64,
    ) -> Option<NativeFoundWindow> {
        if candidate_pids.is_empty() {
            return None;
        }
        let mut state = EnumSearchState {
            candidate_pids: candidate_pids.into_iter().collect(),
            require_visible,
            best: None,
        };

        unsafe {
            EnumWindows(
                Some(enum_chrome_zalo_proc),
                (&mut state as *mut EnumSearchState) as LPARAM,
            );
            if state.best.is_none() {
                let parent = to_hwnd(search_parent_hwnd);
                if !parent.is_null() {
                    EnumChildWindows(
                        parent,
                        Some(enum_chrome_zalo_proc),
                        (&mut state as *mut EnumSearchState) as LPARAM,
                    );
                }
            }
        }

        state.best
    }

    pub fn get_window_rect(hwnd_val: f64) -> Option<NativeWin32Rect> {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return None;
            }
            let mut rect: RECT = zeroed();
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return None;
            }
            Some(NativeWin32Rect {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
            })
        }
    }

    pub fn get_window_visible_rect(hwnd_val: f64) -> Option<NativeWin32Rect> {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return None;
            }
            let mut ext: RECT = zeroed();
            let hr = DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                (&mut ext as *mut RECT) as *mut c_void,
                size_of::<RECT>() as u32,
            );
            if hr == 0 && ext.right > ext.left && ext.bottom > ext.top {
                return Some(NativeWin32Rect {
                    left: ext.left,
                    top: ext.top,
                    right: ext.right,
                    bottom: ext.bottom,
                });
            }
        }
        get_window_rect(hwnd_val)
    }

    fn measure_dwm_invisible_insets(hwnd_val: f64, scale_factor: f64) -> (i32, i32, i32, i32) {
        let fallback = (7.0 * scale_factor).round().max(6.0) as i32;
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            // When a window is hidden (SW_HIDE), DWMWA_EXTENDED_FRAME_BOUNDS can return
            // stale coordinates from its previous detached/maximized state, producing bogus
            // 0px or 24px insets and causing a visible jump after show.
            if hwnd.is_null() || IsWindowVisible(hwnd) == 0 {
                return (fallback, 0, fallback, fallback);
            }
        }
        let win_rc = match get_window_rect(hwnd_val) {
            Some(r) => r,
            None => return (fallback, 0, fallback, fallback),
        };
        let vis_rc = match get_window_visible_rect(hwnd_val) {
            Some(r) => r,
            None => return (fallback, 0, fallback, fallback),
        };
        if vis_rc.left < win_rc.left
            || vis_rc.top < win_rc.top
            || vis_rc.right > win_rc.right
            || vis_rc.bottom > win_rc.bottom
        {
            return (fallback, 0, fallback, fallback);
        }
        let left = vis_rc.left - win_rc.left;
        let top = vis_rc.top - win_rc.top;
        let right = win_rc.right - vis_rc.right;
        let bottom = win_rc.bottom - vis_rc.bottom;
        if left > 24 || top > 24 || right > 24 || bottom > 24 {
            return (fallback, 0, fallback, fallback);
        }
        (left, top, right, bottom)
    }

    pub fn is_window_visible(hwnd_val: f64) -> bool {
        let hwnd = to_hwnd(hwnd_val);
        unsafe { !hwnd.is_null() && IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 }
    }

    pub fn is_window_alive(hwnd_val: f64) -> bool {
        let hwnd = to_hwnd(hwnd_val);
        unsafe { !hwnd.is_null() && IsWindow(hwnd) != 0 }
    }

    pub fn is_window_maximized(hwnd_val: f64) -> bool {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return false;
            }
            if IsZoomed(hwnd) != 0 {
                return true;
            }
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
            (style & WS_MAXIMIZE) != 0
        }
    }

    /// Cleanly transitions a maximized or minimized window back to normal (`SW_SHOWNORMAL`,
    /// zero `WS_MAXIMIZE`/`WS_MINIMIZE`) while notifying Chromium/Electron via `SC_RESTORE`
    /// so its internal DirectComposition swapchain & renderer viewport never stay stuck at
    /// stale pre-maximize/post-maximize dimensions.
    unsafe fn ensure_window_restored_normal(h: HWND) -> bool {
        let cur_style = GetWindowLongPtrW(h, GWL_STYLE) as u32;
        let zoomed = IsZoomed(h) != 0 || (cur_style & WS_MAXIMIZE) != 0;
        let iconic = IsIconic(h) != 0 || (cur_style & WS_MINIMIZE) != 0;
        if !zoomed && !iconic {
            return false;
        }

        // Notify Electron/Chromium cleanly via WM_SYSCOMMAND(SC_RESTORE) with short timeout
        // so its BrowserWindow exits maximized/minimized state cleanly without ever deadlocking.
        let mut _res: usize = 0;
        SendMessageTimeoutW(
            h,
            WM_SYSCOMMAND,
            SC_RESTORE as usize,
            0,
            SMTO_ABORTIFHUNG,
            400,
            &mut _res,
        );
        ShowWindow(h, SW_RESTORE);

        // Guarantee WS_MAXIMIZE & WS_MINIMIZE style bits are cleared even if the app suppressed SW_RESTORE
        let after_style = GetWindowLongPtrW(h, GWL_STYLE) as u32;
        if (after_style & (WS_MAXIMIZE | WS_MINIMIZE)) != 0 {
            let cleaned = after_style & !(WS_MAXIMIZE | WS_MINIMIZE);
            SetWindowLongPtrW(h, GWL_STYLE, cleaned as usize as isize);
        }

        let mut wp: WINDOWPLACEMENT = zeroed();
        wp.length = size_of::<WINDOWPLACEMENT>() as u32;
        if GetWindowPlacement(h, &mut wp) != 0 && wp.showCmd != SW_SHOWNORMAL as u32 {
            wp.showCmd = SW_SHOWNORMAL as u32;
            SetWindowPlacement(h, &wp);
        }

        true
    }

    pub fn get_window_parent(hwnd_val: f64) -> f64 {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return 0.0;
            }
            from_hwnd(GetParent(hwnd))
        }
    }

    pub fn get_window_owner(hwnd_val: f64) -> f64 {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return 0.0;
            }
            from_hwnd(GetWindow(hwnd, GW_OWNER))
        }
    }

    pub fn get_window_title(hwnd_val: f64) -> String {
        let hwnd = to_hwnd(hwnd_val);
        unsafe {
            if hwnd.is_null() || IsWindow(hwnd) == 0 {
                return String::new();
            }
            let mut buf = [0u16; 512];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buf[..len as usize])
        }
    }

    /// Returns the `hWndInsertAfter` that places an owned embedded window DIRECTLY above its
    /// owner (Sage Social) in the Z-order -- never above unrelated apps the user has brought in
    /// front of Sage. `None` means the window already sits directly above its owner.
    ///
    /// `SetWindowLongPtrW(GWLP_HWNDPARENT)` re-owns a window WITHOUT re-sorting the Z-order, and
    /// every previous `SetWindowPos` used `SWP_NOZORDER`, so a re-embedded Zalo could stay stuck
    /// BEHIND Sage (which had just been raised by the user's click on "Gan lai").
    unsafe fn insert_after_for_owner(h: HWND, oh: HWND) -> Option<HWND> {
        let prev = GetWindow(oh, GW_HWNDPREV);
        if prev == h {
            return None;
        }
        if prev.is_null() {
            return Some(HWND_TOP);
        }
        let prev_ex = GetWindowLongPtrW(prev, GWL_EXSTYLE) as u32;
        if (prev_ex & WS_EX_TOPMOST) != 0 {
            // Owner is the first non-topmost window: top of the non-topmost band is right above it
            return Some(HWND_TOP);
        }
        Some(prev)
    }

    pub fn embed_window_as_child(child_hwnd_val: f64, owner_hwnd_val: f64) {
        let ch = to_hwnd(child_hwnd_val);
        let oh = to_hwnd(owner_hwnd_val);
        unsafe {
            if ch.is_null() || oh.is_null() || IsWindow(ch) == 0 {
                return;
            }

            // CRITICAL: Unmaximize/restore BEFORE hiding & re-owning so Chromium/Electron
            // cleanly exits maximized viewport state instead of painting a stale compact box!
            ensure_window_restored_normal(ch);

            // Hide ONLY when the Taskbar button must be removed (APPWINDOW -> TOOLWINDOW flip only
            // takes effect in Explorer across a hide/show). The caller re-shows the window at its
            // final rect + Z-order in a single SetWindowPos, so there is no intermediate flash.
            let pre_ex = GetWindowLongPtrW(ch, GWL_EXSTYLE) as u32;
            let needs_taskbar_refresh =
                (pre_ex & WS_EX_APPWINDOW) != 0 || (pre_ex & WS_EX_TOOLWINDOW) == 0;
            if needs_taskbar_refresh && IsWindowVisible(ch) != 0 {
                ShowWindow(ch, SW_HIDE);
            }

            // Detach from any previous WS_CHILD parent so keyboard/IME input is 100% native
            if !GetParent(ch).is_null() && GetWindow(ch, GW_OWNER) != oh {
                SetParent(ch, null_mut());
            }

            // Clear any previous SetWindowRgn so Windows 11 DirectComposition never draws black bars
            // (no forced synchronous repaint here: the caller's show/FRAMECHANGED repaints once).
            SetWindowRgn(ch, null_mut(), 0);

            // Preserve Zalo's native DWM frame style while ensuring no WS_CHILD/WS_POPUP/WS_MAXIMIZE remain,
            // and restore WS_OVERLAPPEDWINDOW if the window had entered borderless F11 fullscreen (no WS_THICKFRAME).
            let cur_style = GetWindowLongPtrW(ch, GWL_STYLE) as u32;
            let missing_frame = (cur_style & WS_THICKFRAME) == 0;
            let mut frame_dirty = needs_taskbar_refresh;
            if missing_frame || (cur_style & (WS_CHILD | WS_POPUP | WS_MAXIMIZE | WS_MINIMIZE)) != 0
            {
                frame_dirty = true;
                let mut clean_style = (cur_style
                    & !(WS_CHILD | WS_POPUP | WS_MAXIMIZE | WS_MINIMIZE))
                    | WS_CLIPSIBLINGS
                    | WS_CLIPCHILDREN;
                if missing_frame {
                    clean_style |= WS_OVERLAPPEDWINDOW;
                }
                SetWindowLongPtrW(ch, GWL_STYLE, clean_style as usize as isize);
            }

            // Hide from Taskbar & Alt+Tab switcher
            let cur_ex = GetWindowLongPtrW(ch, GWL_EXSTYLE) as u32;
            let embedded_ex = (cur_ex & !WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW;
            if embedded_ex != cur_ex {
                SetWindowLongPtrW(ch, GWL_EXSTYLE, embedded_ex as usize as isize);
            }

            // Set Sage Social as strict Win32 owner (Z-order + minimize/restore coupled)
            if GetWindow(ch, GW_OWNER) != oh {
                SetWindowLongPtrW(ch, GWLP_HWNDPARENT, oh as usize as isize);
            }

            // Crisp native Windows 11 rounded corners + no DWM border line
            let round_pref: u32 = DWMWCP_ROUND as u32;
            DwmSetWindowAttribute(
                ch,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                (&round_pref as *const u32) as *const c_void,
                size_of::<u32>() as u32,
            );
            let border_none: u32 = DWMWA_COLOR_NONE;
            DwmSetWindowAttribute(
                ch,
                DWMWA_BORDER_COLOR as u32,
                (&border_none as *const u32) as *const c_void,
                size_of::<u32>() as u32,
            );

            if frame_dirty {
                SetWindowPos(
                    ch,
                    null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }

    pub fn detach_child_window_to_floating(child_hwnd_val: f64) {
        let ch = to_hwnd(child_hwnd_val);
        unsafe {
            if ch.is_null() || IsWindow(ch) == 0 {
                return;
            }

            ShowWindow(ch, SW_HIDE);
            SetParent(ch, null_mut());
            SetWindowLongPtrW(ch, GWLP_HWNDPARENT, 0);
            SetWindowRgn(ch, null_mut(), 0);

            // Keep WS_VISIBLE cleared until ShowWindow(SW_SHOWNORMAL) so Windows sends a real
            // WM_SHOWWINDOW(TRUE) notification to Chromium after positioning.
            let cur_style = GetWindowLongPtrW(ch, GWL_STYLE) as u32;
            let floating_style =
                (cur_style & !(WS_CHILD | WS_POPUP | WS_VISIBLE)) | WS_OVERLAPPEDWINDOW;
            SetWindowLongPtrW(ch, GWL_STYLE, floating_style as usize as isize);

            let cur_ex = GetWindowLongPtrW(ch, GWL_EXSTYLE) as u32;
            let floating_ex = (cur_ex & !WS_EX_TOOLWINDOW) | WS_EX_APPWINDOW;
            SetWindowLongPtrW(ch, GWL_EXSTYLE, floating_ex as usize as isize);

            SetWindowPos(
                ch,
                HWND_TOP,
                120,
                80,
                1080,
                720,
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            ShowWindow(ch, SW_SHOWNORMAL);
            BringWindowToTop(ch);
            SetForegroundWindow(ch);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn position_embedded_child(
        hwnd_val: f64,
        owner_hwnd_val: f64,
        client_x: i32,
        client_y: i32,
        client_width: i32,
        client_height: i32,
        scale_factor: f64,
        show: bool,
        activate: bool,
        size_changed: bool,
        force_relayout: bool,
    ) {
        let h = to_hwnd(hwnd_val);
        let oh = to_hwnd(owner_hwnd_val);
        if client_width <= 0 || client_height <= 0 {
            return;
        }
        unsafe {
            if h.is_null() || oh.is_null() || IsWindow(h) == 0 || IsWindow(oh) == 0 {
                return;
            }
            let owner_rect = match get_window_visible_rect(owner_hwnd_val)
                .or_else(|| get_window_rect(owner_hwnd_val))
            {
                Some(r) => r,
                None => return,
            };

            let was_visible = IsWindowVisible(h) != 0;
            let was_restored = ensure_window_restored_normal(h);
            let need_relayout = force_relayout || was_restored;

            let (left_in, top_in, right_in, bottom_in) =
                measure_dwm_invisible_insets(hwnd_val, scale_factor);

            let screen_x = owner_rect.left + client_x - left_in;
            let screen_y = owner_rect.top + client_y - top_in;
            let width = client_width + left_in + right_in;
            let height = client_height + top_in + bottom_in;

            // Compare against the live outer rect so redundant cross-process SetWindowPos calls
            // (each one is a synchronous WM_WINDOWPOSCHANGING/CHANGED round-trip into Zalo's UI
            // thread that blocks Sage's browser UI thread) are skipped entirely.
            let cur_rect = get_window_rect(hwnd_val);
            let size_differs = match &cur_rect {
                Some(r) => (r.right - r.left) != width || (r.bottom - r.top) != height,
                None => true,
            };
            let pos_differs = match &cur_rect {
                Some(r) => r.left != screen_x || r.top != screen_y,
                None => true,
            };
            // `size_changed` from JS is a hint; the live rect is the source of truth.
            let _ = size_changed;

            // When showing + activating (e.g. re-embed "Gan lai" or tab switch), raise cleanly
            // to HWND_TOP so Zalo immediately sits above Sage and accepts input. Otherwise place
            // it directly above its owner (Sage) without jumping over unrelated foreground apps.
            let z_after = if !show {
                None
            } else if activate {
                Some(HWND_TOP)
            } else {
                insert_after_for_owner(h, oh)
            };

            // FAST PATH (window drag / idle drift): already visible, no activation, no relayout,
            // already correctly stacked -> non-blocking SWP_ASYNCWINDOWPOS (or nothing at all).
            if show && was_visible && !activate && !need_relayout && z_after.is_none() {
                if pos_differs || size_differs {
                    let mut fast = SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS;
                    if !size_differs {
                        fast |= SWP_NOSIZE;
                    }
                    SetWindowPos(h, null_mut(), screen_x, screen_y, width, height, fast);
                }
                return;
            }

            // Keep WINDOWPLACEMENT normal rect synced after a maximize/minimize escape so Windows
            // never snaps back to stale bounds (never re-activates: SW_SHOWNOACTIVATE unless asked).
            if was_restored {
                let mut wp: WINDOWPLACEMENT = zeroed();
                wp.length = size_of::<WINDOWPLACEMENT>() as u32;
                if GetWindowPlacement(h, &mut wp) != 0 {
                    wp.showCmd = if !show || !was_visible {
                        SW_HIDE as u32
                    } else if activate {
                        SW_SHOWNORMAL as u32
                    } else {
                        SW_SHOWNOACTIVATE as u32
                    };
                    wp.rcNormalPosition = RECT {
                        left: screen_x,
                        top: screen_y,
                        right: screen_x + width,
                        bottom: screen_y + height,
                    };
                    SetWindowPlacement(h, &wp);
                }
            }

            // Position, resize, apply frame changes, and set Z-order FIRST.
            // CRITICAL: When transitioning hidden -> visible (!was_visible && show), do NOT pass
            // SWP_SHOWWINDOW here! SetWindowPos(SWP_SHOWWINDOW) flips WS_VISIBLE without sending
            // WM_SHOWWINDOW(TRUE), which leaves Chromium/Electron thinking the window is still
            // hidden after ShowWindow(SW_HIDE). Keeping it hidden here and calling ShowWindow()
            // immediately below delivers a real WM_SHOWWINDOW(TRUE) with zero pre-move flash!
            let mut flags: u32 = 0;
            if z_after.is_none() {
                flags |= SWP_NOZORDER;
            }
            if !activate || !was_visible {
                flags |= SWP_NOACTIVATE;
            }
            if !size_differs && !need_relayout {
                flags |= SWP_NOSIZE;
            }
            if !pos_differs && !need_relayout {
                flags |= SWP_NOMOVE;
            }
            if need_relayout {
                flags |= SWP_FRAMECHANGED;
            }

            SetWindowPos(
                h,
                z_after.unwrap_or(null_mut()),
                screen_x,
                screen_y,
                width,
                height,
                flags,
            );

            if show {
                if !was_visible || IsWindowVisible(h) == 0 {
                    ShowWindow(h, if activate { SW_SHOW } else { SW_SHOWNOACTIVATE });
                }

                // Chromium only rebuilds its DirectComposition swapchain on a REAL size change.
                // If a relayout was requested but the outer size is identical (e.g. right after a
                // maximize escape), nudge 1px once -- never on normal moves, and never with the
                // old synchronous RDW_UPDATENOW (which blocked Sage's UI thread on Zalo's paint).
                if need_relayout && !size_differs && width > 40 {
                    SetWindowPos(
                        h,
                        null_mut(),
                        screen_x,
                        screen_y,
                        width - 1,
                        height,
                        SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOMOVE,
                    );
                    SetWindowPos(
                        h,
                        null_mut(),
                        screen_x,
                        screen_y,
                        width,
                        height,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                    RedrawWindow(
                        h,
                        core::ptr::null(),
                        null_mut(),
                        RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_FRAME,
                    );
                }

                if activate {
                    // Sage owns the foreground (the user just clicked inside it), so this hand-off
                    // is permitted: raise + focus Zalo immediately so it accepts clicks/typing.
                    BringWindowToTop(h);
                    SetForegroundWindow(h);
                }
            }
        }
    }

    pub fn hide_native_window(hwnd_val: f64) {
        let h = to_hwnd(hwnd_val);
        unsafe {
            if !h.is_null() && IsWindow(h) != 0 {
                ShowWindow(h, SW_HIDE);
            }
        }
    }

    pub fn focus_native_window(hwnd_val: f64) {
        let h = to_hwnd(hwnd_val);
        unsafe {
            if h.is_null() || IsWindow(h) == 0 {
                return;
            }
            if IsIconic(h) != 0 {
                ShowWindow(h, SW_RESTORE);
            }
            ShowWindow(h, SW_SHOW);
            BringWindowToTop(h);
            SetForegroundWindow(h);
        }
    }

    pub fn request_graceful_window_close(hwnd_val: f64) {
        let h = to_hwnd(hwnd_val);
        unsafe {
            if !h.is_null() && IsWindow(h) != 0 {
                PostMessageW(h, WM_CLOSE, 0, 0);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn list_processes_by_name(_: &str) -> Vec<NativeProcessInfo> { Vec::new() }
    pub fn find_chrome_window_by_pids(_: Vec<u32>, _: bool, _: f64) -> Option<NativeFoundWindow> { None }
    pub fn get_window_rect(_: f64) -> Option<NativeWin32Rect> { None }
    pub fn get_window_visible_rect(_: f64) -> Option<NativeWin32Rect> { None }
    pub fn is_window_visible(_: f64) -> bool { false }
    pub fn is_window_alive(_: f64) -> bool { false }
    pub fn is_window_maximized(_: f64) -> bool { false }
    pub fn get_window_parent(_: f64) -> f64 { 0.0 }
    pub fn get_window_owner(_: f64) -> f64 { 0.0 }
    pub fn get_window_title(_: f64) -> String { String::new() }
    pub fn embed_window_as_child(_: f64, _: f64) {}
    pub fn detach_child_window_to_floating(_: f64) {}
    #[allow(clippy::too_many_arguments)]
    pub fn position_embedded_child(_: f64, _: f64, _: i32, _: i32, _: i32, _: i32, _: f64, _: bool, _: bool, _: bool, _: bool) {}
    pub fn hide_native_window(_: f64) {}
    pub fn focus_native_window(_: f64) {}
    pub fn request_graceful_window_close(_: f64) {}
}

#[napi]
pub fn list_win32_processes_by_name(exe_name: String) -> Vec<NativeProcessInfo> {
    imp::list_processes_by_name(&exe_name)
}

#[napi]
pub fn find_chrome_window_by_pids(
    candidate_pids: Vec<u32>,
    require_visible: bool,
    search_parent_hwnd: f64,
) -> Option<NativeFoundWindow> {
    imp::find_chrome_window_by_pids(candidate_pids, require_visible, search_parent_hwnd)
}

#[napi]
pub fn get_window_rect(hwnd: f64) -> Option<NativeWin32Rect> {
    imp::get_window_rect(hwnd)
}

#[napi]
pub fn get_window_visible_rect(hwnd: f64) -> Option<NativeWin32Rect> {
    imp::get_window_visible_rect(hwnd)
}

#[napi]
pub fn is_window_visible(hwnd: f64) -> bool {
    imp::is_window_visible(hwnd)
}

#[napi]
pub fn is_window_alive(hwnd: f64) -> bool {
    imp::is_window_alive(hwnd)
}

#[napi]
pub fn is_window_maximized(hwnd: f64) -> bool {
    imp::is_window_maximized(hwnd)
}

#[napi]
pub fn get_window_parent(hwnd: f64) -> f64 {
    imp::get_window_parent(hwnd)
}

#[napi]
pub fn get_window_owner(hwnd: f64) -> f64 {
    imp::get_window_owner(hwnd)
}

#[napi]
pub fn get_window_title(hwnd: f64) -> String {
    imp::get_window_title(hwnd)
}

#[napi]
pub fn embed_window_as_child(child_hwnd: f64, owner_hwnd: f64) {
    imp::embed_window_as_child(child_hwnd, owner_hwnd);
}

#[napi]
pub fn detach_child_window_to_floating(child_hwnd: f64) {
    imp::detach_child_window_to_floating(child_hwnd);
}

#[napi]
#[allow(clippy::too_many_arguments)]
pub fn position_embedded_child(
    hwnd: f64,
    owner_hwnd: f64,
    client_x: i32,
    client_y: i32,
    client_width: i32,
    client_height: i32,
    scale_factor: f64,
    show: bool,
    activate: bool,
    size_changed: bool,
    force_relayout: bool,
) {
    imp::position_embedded_child(
        hwnd,
        owner_hwnd,
        client_x,
        client_y,
        client_width,
        client_height,
        scale_factor,
        show,
        activate,
        size_changed,
        force_relayout,
    );
}

#[napi]
pub fn hide_native_window(hwnd: f64) {
    imp::hide_native_window(hwnd);
}

#[napi]
pub fn focus_native_window(hwnd: f64) {
    imp::focus_native_window(hwnd);
}

#[napi]
pub fn request_graceful_window_close(hwnd: f64) {
    imp::request_graceful_window_close(hwnd);
}
