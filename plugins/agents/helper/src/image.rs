//! `image`: the bytes of one byte range of a transcript, which is where a reference says an image's base64 text is,
//! at most one chunk at a time so that an answer stays under the exec's output limit.

use crate::args::{Root, Transcript};
use crate::failure::Failure;
use std::io::{Read, Seek, SeekFrom, Write};

/// The most bytes one call prints.
pub const CHUNK_BYTES: u64 = 4 << 20;
const PIECE: usize = 64 * 1024;

/// Prints `[start, end)` of the file, cut at `CHUNK_BYTES`; the caller asks again from where this one stopped.
pub fn run(root: &Root, path: &Transcript, start: u64, end: u64, out: &mut impl Write) -> Result<(), Failure> {
    if start >= end {
        return Err(Failure::refused("the range is empty"));
    }
    let mut file = root.open(path)?;
    if end > file.metadata()?.len() {
        return Err(Failure::refused("the range is past the end of the file"));
    }
    file.seek(SeekFrom::Start(start))?;
    let mut reader = file.take((end - start).min(CHUNK_BYTES));
    let mut piece = vec![0_u8; PIECE];
    loop {
        let read = reader.read(&mut piece)?;
        if read == 0 {
            return Ok(());
        }
        out.write_all(&piece[..read])?;
    }
}
