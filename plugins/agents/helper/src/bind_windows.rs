//! The Windows side of `bind`. Claude Code records `procStart` there as the process's creation time, the raw
//! `FILETIME` of `GetProcessTimes` (100 ns ticks since 1601) written as an unsigned decimal number, so a recorded value
//! is accepted only when it is that number written the same way (see `same_start`).
//!
//! No documented call returns another process's environment on Windows, and the helper never reads another process's
//! memory, so the config folder is the one the helper's own environment names: `CLAUDE_CONFIG_DIR`, else `.claude`
//! under `USERPROFILE` (see `config_root`). A Claude Code started with another `CLAUDE_CONFIG_DIR` is then a
//! "can't tell" for a `bind` with no `ROOT`.
//!
//! A process is asked about only when it is running and belongs to the helper's own user, which is told by comparing
//! the user SID of its token with the helper's own. Any call that fails, such as the access denied that an elevated
//! process gives, leaves the answer "can't tell".

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Whether a recorded `procStart` is the creation time `creation` written as Claude Code writes it: digits only, no
/// sign, no leading zero, no space, so that a value off by one tick, empty, negative, not a number or over `u64` is
/// refused.
pub fn same_start(recorded: &str, creation: u64) -> bool {
    recorded == creation.to_string()
}

/// Claude Code's config folder as the helper's own environment names it: `CLAUDE_CONFIG_DIR` when set (even empty),
/// else `.claude` under `USERPROFILE`; none when neither is set. A value that is not an absolute folder is refused
/// later, by `args::root` on `<root>/projects`, before any file under it is read.
pub fn config_root(config_dir: Option<OsString>, user_profile: Option<OsString>) -> Option<PathBuf> {
    match config_dir {
        Some(dir) => Some(PathBuf::from(dir)),
        None => user_profile.map(|profile| Path::new(&profile).join(".claude")),
    }
}

/// The fixed part of a SID (revision, sub-authority count and identifier authority), which says how long the rest is.
const SID_HEADER: usize = 8;
/// The longest a SID can be: the header and 15 sub-authorities of 4 bytes.
const LARGEST_SID: usize = 68;

/// The length of the SID that starts at address `sid_start`, when the whole SID lies inside the buffer of
/// `buffer_size` bytes that starts at address `buffer_start`; none otherwise. `length_of_sid` asks the system for the
/// length, which it works out from the header, so it is called only once the header lies inside the buffer; a length
/// shorter than the header, longer than a SID can be, or reaching past the end of the buffer is refused.
pub fn sid_length_within(buffer_start: usize, buffer_size: usize, sid_start: usize, length_of_sid: impl FnOnce() -> usize) -> Option<usize> {
    let room = buffer_size.checked_sub(sid_start.checked_sub(buffer_start)?)?;
    if room < SID_HEADER {
        return None;
    }
    let length = length_of_sid();
    (SID_HEADER..=LARGEST_SID.min(room)).contains(&length).then_some(length)
}

#[cfg(windows)]
pub use system::{UserSid, own_user, start_and_root};

/// How the Windows API is called here: the process, its token and the user in it.
#[cfg(windows)]
mod system {
    use super::{config_root, same_start, sid_length_within};
    use std::path::{Path, PathBuf};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, STILL_ACTIVE};
    use windows_sys::Win32::Security::{EqualSid, GetLengthSid, GetTokenInformation, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetExitCodeProcess, GetProcessTimes, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};

    /// The most bytes of a token's user that are read: its SID is at most 68 bytes, so more means the answer is not one.
    const LARGEST_TOKEN_USER: usize = 1024;

    /// A handle this program opened, closed when it goes out of scope on every path.
    struct Handle(HANDLE);

    impl Handle {
        /// The handle a call returned, or none for the null one it returns when it fails.
        fn owned(raw: HANDLE) -> Option<Self> {
            (!raw.is_null()).then_some(Self(raw))
        }
    }

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: the handle was returned by a call that opened it, is owned only by this value and is closed here once.
            unsafe { CloseHandle(self.0) };
        }
    }

    /// The security identifier of a user, as the bytes of the SID, held in 4-byte units because a SID is read as such.
    #[derive(Debug)]
    pub struct UserSid(Vec<u32>);

    impl UserSid {
        /// A copy of the SID of `length` bytes at `sid`.
        ///
        /// # Safety
        /// `sid` must be readable for `length` bytes for the call.
        unsafe fn copy_of(sid: PSID, length: usize) -> Self {
            let mut words = vec![0_u32; length.div_ceil(size_of::<u32>())];
            // SAFETY: the caller promises the SID is readable for `length` bytes, `words` is writable for at least as many, and they are two allocations.
            unsafe { std::ptr::copy_nonoverlapping(sid.cast::<u8>().cast_const(), words.as_mut_ptr().cast::<u8>(), length) };
            Self(words)
        }

        fn is_the_user_of(&self, other: &Self) -> bool {
            // SAFETY: both hold a whole SID copied by `copy_of`, aligned and alive for the call, and `EqualSid` only reads them.
            unsafe { EqualSid(self.0.as_ptr().cast_mut().cast(), other.0.as_ptr().cast_mut().cast()) != 0 }
        }
    }

    /// The token of `process`, opened for query only.
    fn token_of(process: HANDLE) -> Option<Handle> {
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: `process` is a handle open for querying (or the pseudo handle of this process) and `token` is a writable
        // handle that the call fills on success.
        let opened = unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) };
        if opened == 0 { None } else { Handle::owned(token) }
    }

    /// The user a token is of.
    fn user_of(token: &Handle) -> Option<UserSid> {
        let mut needed = 0_u32;
        // SAFETY: a null buffer of length 0 only asks for the size, written to `needed`, a writable u32.
        unsafe { GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut needed) };
        let size = usize::try_from(needed).ok().filter(|size| (size_of::<TOKEN_USER>()..=LARGEST_TOKEN_USER).contains(size))?;
        // Units of 8 bytes, so that the TOKEN_USER the call writes at the start is aligned.
        let mut buffer = vec![0_u64; size.div_ceil(size_of::<u64>())];
        let mut written = 0_u32;
        // SAFETY: `buffer` is writable for at least `needed` bytes and `written` is a writable u32.
        let asked = unsafe { GetTokenInformation(token.0, TokenUser, buffer.as_mut_ptr().cast(), needed, &mut written) };
        if asked == 0 {
            return None;
        }
        // SAFETY: the call wrote a TOKEN_USER at the start of `buffer`, which is aligned for it and alive.
        let sid = unsafe { (*buffer.as_ptr().cast::<TOKEN_USER>()).User.Sid };
        let length_of_sid = || {
            // SAFETY: `sid_length_within` calls this only once the 8-byte header at `sid` lies inside `buffer`, which is
            // alive, and `GetLengthSid` reads nothing but that header.
            usize::try_from(unsafe { GetLengthSid(sid) }).unwrap_or(usize::MAX)
        };
        let length = sid_length_within(buffer.as_ptr() as usize, size, sid as usize, length_of_sid)?;
        // SAFETY: `sid_length_within` found the whole SID of `length` bytes inside `buffer`, which is alive here.
        Some(unsafe { UserSid::copy_of(sid, length) })
    }

    /// The user the helper runs as.
    pub fn own_user() -> Option<UserSid> {
        // SAFETY: `GetCurrentProcess` takes no argument and returns a pseudo handle that is never closed.
        let me = unsafe { GetCurrentProcess() };
        user_of(&token_of(me)?)
    }

    /// Whether the process of `process` has not exited: an exited process stays readable while a handle to it is open.
    fn is_running(process: &Handle) -> bool {
        let mut code = 0_u32;
        // SAFETY: `process` is an open handle and `code` is a writable u32.
        let asked = unsafe { GetExitCodeProcess(process.0, &mut code) };
        asked != 0 && code == STILL_ACTIVE.cast_unsigned()
    }

    /// When the process of `process` was created, as the raw `FILETIME`.
    fn creation_time(process: &Handle) -> Option<u64> {
        let (mut creation, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        // SAFETY: `process` is an open handle opened for querying and the four times are writable FILETIMEs.
        let asked = unsafe { GetProcessTimes(process.0, &mut creation, &mut exit, &mut kernel, &mut user) };
        (asked != 0).then(|| (u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime))
    }

    /// A test of a recorded `procStart` against when `pid` was created, and the config folder: `root` when the caller
    /// knows it, else the one the helper's own environment names. None unless `pid` is a running process of the user
    /// `own`, whose creation time could be read.
    pub fn start_and_root(own: &UserSid, pid: u64, root: Option<&Path>) -> Option<(impl Fn(&str) -> bool, PathBuf)> {
        // SAFETY: `OpenProcess` takes plain values and returns a new handle or null; nothing of ours is read or written.
        let process = Handle::owned(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, u32::try_from(pid).ok()?) })?;
        if !is_running(&process) || !own.is_the_user_of(&user_of(&token_of(process.0)?)?) {
            return None;
        }
        let creation = creation_time(&process).filter(|_| is_running(&process))?;
        let root = match root {
            Some(root) => root.to_path_buf(),
            None => config_root(std::env::var_os("CLAUDE_CONFIG_DIR"), std::env::var_os("USERPROFILE"))?,
        };
        Some((move |recorded: &str| same_start(recorded, creation), root))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const ANYWHERE: &str = "C:\\config";

        #[test]
        fn a_running_process_of_the_helpers_own_user_is_asked_about_and_one_of_another_user_is_not() {
            let own = own_user().expect("the helper's own user is read");
            let pid = u64::from(std::process::id());
            assert!(start_and_root(&own, pid, Some(Path::new(ANYWHERE))).is_some(), "the process of the helper's own user is asked about");
            let mut other = own_user().expect("the helper's own user is read");
            *other.0.last_mut().expect("a SID has words") ^= 1;
            assert!(start_and_root(&other, pid, Some(Path::new(ANYWHERE))).is_none(), "a process of a user whose SID differs by one bit is not");
        }

        #[test]
        fn the_start_test_of_a_running_process_refuses_a_creation_time_it_did_not_have() {
            let own = own_user().expect("the helper's own user is read");
            let (started_as, root) = start_and_root(&own, u64::from(std::process::id()), Some(Path::new(ANYWHERE))).expect("the helper's own process is asked about");
            assert_eq!(root, PathBuf::from(ANYWHERE));
            assert!(!started_as("1") && !started_as("") && !started_as("not a number"));
        }

        #[test]
        fn a_pid_too_large_for_a_process_id_is_not_asked_about() {
            let own = own_user().expect("the helper's own user is read");
            assert!(start_and_root(&own, u64::from(u32::MAX) + 1, Some(Path::new(ANYWHERE))).is_none());
        }
    }
}
