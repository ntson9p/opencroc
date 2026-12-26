//! Turns SVG drawings into PNG pictures. The app does not need this, because
//! browsers can do it. The MCP server has no browser, so it loads this crate as a
//! WebAssembly file of its own.
//!
//! Calls work as in `crates/wasm`: the caller writes a request into memory from
//! `picture_alloc`, the called function takes it and returns `OK`, `FAILED` or
//! `TOO_LARGE`, and the answer or the reason lies at `picture_reply_ptr` until the next call.

mod painter;

pub use painter::{Failure, Painter};
use std::cell::RefCell;

/// Raised when the functions below change in a way that breaks callers.
const ABI_VERSION: u32 = 2;
const OK: u32 = 0;
const FAILED: u32 = 1;
/// The user can do something about it.
const TOO_LARGE: u32 = 2;

thread_local! {
    static PAINTER: RefCell<Painter> = RefCell::new(Painter::default());
    static REPLY: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn answer(result: Result<Vec<u8>, Failure>) -> u32 {
    let (status, reply) = match result {
        Ok(bytes) => (OK, bytes),
        Err(Failure::Wrong(reason)) => (FAILED, reason.into_bytes()),
        Err(Failure::TooLarge(reason)) => (TOO_LARGE, reason.into_bytes()),
    };
    REPLY.replace(reply);
    status
}

/// Takes back a request that the caller wrote into memory from `picture_alloc`.
///
/// # Safety
/// `ptr` and `len` must come from one `picture_alloc(len)` call, used only once.
unsafe fn take(ptr: *mut u8, len: usize) -> Box<[u8]> {
    // SAFETY: `picture_alloc` made exactly this boxed slice and gave it away.
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) }
}

#[no_mangle]
pub extern "C" fn picture_abi() -> u32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn picture_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

#[no_mangle]
pub extern "C" fn picture_reply_ptr() -> *const u8 {
    REPLY.with_borrow(|reply| reply.as_ptr())
}

#[no_mangle]
pub extern "C" fn picture_reply_len() -> usize {
    REPLY.with_borrow(|reply| reply.len())
}

/// Request: a font file. All texts are drawn with these fonts: first one for usual
/// letters, then one for bold ones, then others for signs that both do not have.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn picture_font(ptr: *mut u8, len: usize) -> u32 {
    let request = unsafe { take(ptr, len) };
    let added = PAINTER.with_borrow_mut(|painter| painter.add_font(&request));
    answer(added.map(|()| Vec::new()).map_err(Failure::Wrong))
}

/// Request: an SVG drawing. Reply: a PNG picture, `width` pixels wide.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn picture_draw(ptr: *mut u8, len: usize, width: u32) -> u32 {
    let request = unsafe { take(ptr, len) };
    answer(PAINTER.with_borrow(|painter| painter.draw(&request, width)))
}

/// Request: a text. Returns how wide it is if its letters are 1 high.
///
/// # Safety
/// See `take`.
#[no_mangle]
pub unsafe extern "C" fn picture_text_width(ptr: *mut u8, len: usize, bold: u32) -> f64 {
    let request = unsafe { take(ptr, len) };
    let text = String::from_utf8_lossy(&request);
    PAINTER.with_borrow(|painter| painter.text_width(&text, bold != 0))
}
