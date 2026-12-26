//! Overheard's engine. Everything here runs on the reader's own machine, inside a browser worker.

pub mod about;
pub mod analyze;
pub mod doc;
pub mod dossier;
pub mod engine;
pub mod index;
pub mod parse;
pub mod text;
pub mod video;
pub mod words;
pub mod zip;
pub mod zst;

/// The browser side of the engine: a few plain functions, no generated glue.
///
/// Requests are JSON plus optional bytes. Replies are a pointer to
/// `[length: u32][kind: u8][payload]`, where kind is 0 for JSON, 1 for bytes and 2 for an error message.
#[cfg(target_arch = "wasm32")]
mod wasm {
    use crate::engine::{Engine, Reply};
    use std::cell::RefCell;

    #[link(wasm_import_module = "host")]
    extern "C" {
        /// Fill memory with the next bytes of the file being streamed. Returns how many, 0 at the end, or -1.
        fn read(ptr: *mut u8, len: usize) -> i32;
        fn report(ptr: *const u8, len: usize);
    }

    struct HostFile;
    impl std::io::Read for HostFile {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            match unsafe { read(buf.as_mut_ptr(), buf.len()) } {
                n if n < 0 => Err(std::io::Error::other("the browser could not read the file")),
                n => Ok(n as usize),
            }
        }
    }

    thread_local!(static ENGINE: RefCell<Option<Engine>> = const { RefCell::new(None) });

    #[no_mangle]
    pub extern "C" fn take_memory(len: usize) -> *mut u8 {
        let mut v = Vec::<u8>::with_capacity(len.max(1));
        let p = v.as_mut_ptr();
        std::mem::forget(v);
        p
    }

    /// # Safety
    /// `ptr` must come from `take_memory(len)` or be a reply of that total length.
    #[no_mangle]
    pub unsafe extern "C" fn give_memory(ptr: *mut u8, len: usize) {
        drop(unsafe { Vec::from_raw_parts(ptr, 0, len.max(1)) })
    }

    /// # Safety
    /// Both ranges must be readable. The caller still owns them afterwards.
    #[no_mangle]
    pub unsafe extern "C" fn call(req: *const u8, req_len: usize, data: *const u8, data_len: usize) -> *mut u8 {
        std::panic::set_hook(Box::new(|p| {
            let m = p.to_string();
            unsafe { report(m.as_ptr(), m.len()) }
        }));
        let (req, data) = unsafe {
            (
                std::slice::from_raw_parts(req, req_len),
                if data_len == 0 { &[][..] } else { std::slice::from_raw_parts(data, data_len) },
            )
        };
        let (kind, body) = match serde_json::from_slice::<serde_json::Value>(req) {
            Err(e) => (2u8, format!("Bad request: {e}").into_bytes()),
            Ok(r) => ENGINE.with(|e| {
                let mut e = e.borrow_mut();
                let e = e.get_or_insert_with(Engine::new);
                let out = if r["op"] == "stream" { e.stream(&r, HostFile).map(Reply::Json) } else { e.call(&r, data) };
                match out {
                    Ok(Reply::Json(v)) => (0, v.to_string().into_bytes()),
                    Ok(Reply::Bytes(b)) => (1, b),
                    Err(m) => (2, m.into_bytes()),
                }
            }),
        };
        let mut out = Vec::with_capacity(body.len() + 5);
        out.extend((body.len() as u32).to_le_bytes());
        out.push(kind);
        out.extend(body);
        out.shrink_to_fit();
        let p = out.as_mut_ptr();
        std::mem::forget(out);
        p
    }
}
