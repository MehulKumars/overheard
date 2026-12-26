//! Opening Reddit's archive files (.zst) in less memory than they ask for.
//!
//! These files say how far back they may refer to earlier text, and whoever opens one has to keep that much of it.
//! Reddit's archives say 2 GB, which a browser can't hold in one piece. Most never use it, because they unpack to less.
//! So the figure is lowered to what does fit, and a file that really does reach further back is read up to that point.
use ruzstd::decoding::errors::{
    DecodeBlockContentError, DecompressBlockError, ExecuteSequencesError, FrameDecoderError,
};
use ruzstd::decoding::{BlockDecodingStrategy, FrameDecoder};
use std::io::{Chain, Cursor, Error, Read, Result};

/// The most earlier text we keep. The decoder doubles its memory as it grows, and the next step up would be too big.
pub const MOST: u64 = 960 << 20;
/// `MOST` as the file format writes it: 2^(10+19) bytes, and seven eighths as much again.
const MOST_BYTE: u8 = 19 << 3 | 7;
const ONE_PIECE: u8 = 0x20;

/// One part of the file. Files made in pieces have several.
pub struct Frame<R> {
    pub src: Chain<Cursor<Vec<u8>>, R>,
    pub lowered: bool,
}

/// Start on the next part, lowering how far back it says it reaches if that's too far.
pub fn next<R: Read>(mut src: R) -> Result<Frame<R>> {
    // Four bytes that mark the format, one of flags, and at least one more. No part is shorter.
    let mut head = Vec::new();
    src.by_ref().take(6).read_to_end(&mut head)?;
    let mut lowered = false;
    if let [0x28, 0xB5, 0x2F, 0xFD, flags, far] = head[..] {
        if flags & ONE_PIECE == 0 {
            lowered = far > MOST_BYTE;
            if lowered {
                head[5] = MOST_BYTE;
            }
        } else if flags >> 6 >= 2 {
            // Made in one piece: it may refer back to its very start, so its own size is the distance.
            // The size comes last, in 4 or 8 bytes, after a dictionary number of 0, 1, 2 or 4.
            let at = 5 + [0, 1, 2, 4][(flags & 3) as usize];
            let end = at + if flags >> 6 == 2 { 4 } else { 8 };
            src.by_ref().take(end as u64 - 6).read_to_end(&mut head)?;
            let size = head.get(at..end).map_or(0, |b| b.iter().rev().fold(0, |n, x| n << 8 | *x as u64));
            lowered = size > MOST;
            if lowered {
                head[4] &= !ONE_PIECE;
                head.insert(5, MOST_BYTE);
            }
        }
    }
    Ok(Frame { src: Cursor::new(head).chain(src), lowered })
}

/// Unpacks one part, a block at a time.
pub struct Unpacked<R> {
    dec: FrameDecoder,
    src: Chain<Cursor<Vec<u8>>, R>,
    lowered: bool,
    /// Set when the file reached further back than we keep. Everything before that point has been read.
    pub cut: bool,
}

impl<R: Read> Unpacked<R> {
    pub fn new(mut frame: Frame<R>) -> std::result::Result<Self, (Frame<R>, FrameDecoderError)> {
        let mut dec = FrameDecoder::new();
        dec.set_max_window_size(MOST);
        match dec.init(&mut frame.src) {
            Ok(()) => Ok(Unpacked { dec, src: frame.src, lowered: frame.lowered, cut: false }),
            Err(e) => Err((frame, e)),
        }
    }
}

impl<R: Read> Read for Unpacked<R> {
    fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
        while self.dec.can_collect() == 0 && !self.dec.is_finished() {
            let Err(e) = self.dec.decode_blocks(&mut self.src, BlockDecodingStrategy::UptoBlocks(1)) else { continue };
            // An empty last block closes the part early, which lets go of all the text it was still holding.
            if !(self.lowered
                && too_far(&e)
                && self.dec.decode_blocks(&[1u8, 0, 0, 0, 0, 0, 0][..], BlockDecodingStrategy::All).is_ok())
            {
                return Err(Error::other(e));
            }
            // With this little unpacked nothing can be too far back, so the file is simply damaged.
            if (self.dec.can_collect() as u64) < MOST / 2 {
                return Err(Error::other(e));
            }
            self.cut = true;
        }
        self.dec.read(buf)
    }
}

fn too_far(e: &FrameDecoderError) -> bool {
    use DecodeBlockContentError::DecompressBlockError as Body;
    use DecompressBlockError::ExecuteSequencesError as Steps;
    matches!(e, FrameDecoderError::FailedToReadBlockBody(Body(Steps(ExecuteSequencesError::DecodebufferError(_)))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_distance_that_is_too_far_is_lowered() {
        let read = |b: &[u8]| {
            let mut f = next(b).unwrap();
            let mut all = Vec::new();
            f.src.read_to_end(&mut all).unwrap();
            (f.lowered, all)
        };
        let two_gb = [0x28, 0xB5, 0x2F, 0xFD, 0x04, 21 << 3, 1, 2, 3];
        assert_eq!(read(&two_gb), (true, vec![0x28, 0xB5, 0x2F, 0xFD, 0x04, MOST_BYTE, 1, 2, 3]));
        let mut small = two_gb;
        small[5] = 13 << 3;
        assert_eq!(read(&small), (false, small.to_vec()));
        // Made in one piece, 1.5 GB and then 200 bytes long.
        let whole = [0x28, 0xB5, 0x2F, 0xFD, 0xA4, 0, 0, 0, 0x60, 9];
        assert_eq!(read(&whole), (true, vec![0x28, 0xB5, 0x2F, 0xFD, 0x84, MOST_BYTE, 0, 0, 0, 0x60, 9]));
        let short = [0x28, 0xB5, 0x2F, 0xFD, 0x24, 200, 9];
        assert_eq!(read(&short), (false, short.to_vec()));
        assert_eq!(read(&[1, 2]), (false, vec![1, 2]));
        assert_eq!((1u64 << (10 + (MOST_BYTE >> 3))) / 8 * (8 + (MOST_BYTE & 7) as u64), MOST);
    }
}
