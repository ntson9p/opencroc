//! The only crate that talks to JavaScript.
//!
//! The browser, Node.js and tests all load the same WebAssembly file, so the
//! boundary uses plain numbers and bytes instead of generated glue code.
//!
//! How a call works:
//!
//! 1. The caller reserves memory with `lab_alloc` and writes its request there.
//!    The called function takes ownership and frees it.
//! 2. The function returns `OK` or `FAILED`.
//! 3. Text and bytes are left at `lab_reply_ptr`, measured values at
//!    `lab_values_ptr`, and recorded ones at `lab_rows_ptr`. All stay valid until
//!    the next call.
//!
//! Everything that can be tested without WebAssembly is in `host`.

mod host;
mod meter;

use host::Host;
use lab_engine::EngineError;
use std::cell::RefCell;

/// Raised when the functions below change in a way that breaks callers.
const ABI_VERSION: u32 = 5;
const OK: u32 = 0;
const FAILED: u32 = 1;

thread_local! {
    static HOST: RefCell<Host> = RefCell::new(Host::default());
    static CRASH: RefCell<String> = const { RefCell::new(String::new()) };
}

fn call(action: impl FnOnce(&mut Host) -> Result<(), EngineError>) -> u32 {
    HOST.with_borrow_mut(|host| match action(host) {
        Ok(()) => OK,
        Err(error) => {
            host.fail(&error);
            FAILED
        }
    })
}

/// Takes back a request that the caller wrote into memory from `lab_alloc`.
///
/// # Safety
/// `ptr` and `len` must come from one `lab_alloc(len)` call, used only once.
unsafe fn take(ptr: *mut u8, len: usize) -> Box<[u8]> {
    // SAFETY: `lab_alloc` made exactly this boxed slice and gave it away.
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) }
}

#[no_mangle]
pub extern "C" fn lab_abi() -> u32 {
    std::panic::set_hook(Box::new(|info| {
        CRASH.with(|crash| {
            if let Ok(mut text) = crash.try_borrow_mut() {
                *text = info.to_string();
            }
        });
    }));
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn lab_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

#[no_mangle]
pub extern "C" fn lab_reply_ptr() -> *const u8 {
    HOST.with_borrow(|host| host.reply.as_ptr())
}

#[no_mangle]
pub extern "C" fn lab_reply_len() -> usize {
    HOST.with_borrow(|host| host.reply.len())
}

#[no_mangle]
pub extern "C" fn lab_values_ptr() -> *const f64 {
    HOST.with_borrow(|host| host.values.as_ptr())
}

#[no_mangle]
pub extern "C" fn lab_values_len() -> usize {
    HOST.with_borrow(|host| host.values.len())
}

#[no_mangle]
pub extern "C" fn lab_rows_ptr() -> *const f64 {
    HOST.with_borrow(|host| host.rows.as_ptr())
}

#[no_mangle]
pub extern "C" fn lab_rows_len() -> usize {
    HOST.with_borrow(|host| host.rows.len())
}

/// After a crash, the reason. Empty if there was none.
#[no_mangle]
pub extern "C" fn lab_crash_ptr() -> *const u8 {
    CRASH.with_borrow(|text| text.as_ptr())
}

#[no_mangle]
pub extern "C" fn lab_crash_len() -> usize {
    CRASH.with_borrow(|text| text.len())
}

/// Request: a scene as JSON. Reply: `{"session": number}`.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn lab_open(ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    call(|host| host.open(&request))
}

#[no_mangle]
pub extern "C" fn lab_close(session: u32) -> u32 {
    call(|host| host.close(session))
}

/// Request: the edited scene as JSON. Clears the selection.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn lab_apply(session: u32, ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    call(|host| host.apply(session, &request))
}

/// Request: `{"quantities": […], "averages": […], "combined": [[[index, factor], …], …],
/// "squares": false, "recorded": […], "interval": n}`. Everything may be missing.
///
/// After this call and after every `lab_advance` and `lab_restore`, the values are
/// those of the quantities at this moment and then the averages over the call. With
/// `squares`, the means of the squares of everything in `averages` follow. The
/// rows hold the simulated time in nanoseconds and the recorded quantities at the
/// end of every step of the engine, but not more often than every `interval`
/// nanoseconds. When a value jumps, there are two rows for the same moment, before
/// and after. These moments do not depend on how the caller divides time.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn lab_select(session: u32, ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    call(|host| host.select(session, &request))
}

/// `nanos` must be a whole number from 0 to 2^53 - 1. Stops earlier after about
/// `steps` steps of calculation; `lab_time` tells how far it came.
///
/// If `window` is not 0, more values follow for meters: the present values of
/// everything in `averages`, then 1 if the circuit has a rhythm that meters can
/// follow, otherwise 0. As soon as they are known, there follow mean values over the
/// last `window` nanoseconds, or over a whole number of periods near to that, and
/// effective values, which are "not a number" unless the direction changes all the
/// time.
#[no_mangle]
pub extern "C" fn lab_advance(session: u32, nanos: f64, steps: u32, window: f64) -> u32 {
    call(|host| host.advance(session, nanos, steps, window))
}

/// Simulated nanoseconds since the start.
#[no_mangle]
pub extern "C" fn lab_time(session: u32) -> f64 {
    HOST.with_borrow(|host| host.time(session))
}

/// Reply: the snapshot as bytes.
#[no_mangle]
pub extern "C" fn lab_snapshot(session: u32) -> u32 {
    call(|host| host.snapshot(session))
}

/// Request: bytes from `lab_snapshot`.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn lab_restore(session: u32, ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    call(|host| host.restore(session, &request))
}

/// Request: one quantity name as JSON text. Reply: an `Explanation`.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn lab_explain(session: u32, ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    call(|host| host.explain(session, &request))
}

/// Reply: a list of `Notice`.
#[no_mangle]
pub extern "C" fn lab_notices(session: u32) -> u32 {
    call(|host| host.notices(session))
}

/// Reply: hashes that must be equal on every device.
#[no_mangle]
pub extern "C" fn lab_selftest() -> u32 {
    call(Host::selftest)
}
