//! Reading and writing ZIP files, and unpacking gzip.

pub fn crc32(data: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (i, t) in table.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 {
            c = if c & 1 == 1 { 0xEDB88320 ^ (c >> 1) } else { c >> 1 };
        }
        *t = c;
    }
    !data.iter().fold(!0u32, |c, b| table[((c ^ *b as u32) & 0xFF) as usize] ^ (c >> 8))
}

fn u16_at(b: &[u8], i: usize) -> Option<usize> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?) as usize)
}
fn u32_at(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?) as usize)
}

/// Largest single file we will unpack, so a crafted archive can't exhaust memory.
const LIMIT: usize = 1 << 30;

/// Entries whose names pass `want`, unpacked.
pub fn read(b: &[u8], want: impl Fn(&str) -> bool) -> Result<Vec<(String, Vec<u8>)>, String> {
    let bad = || "That ZIP file is damaged or incomplete. Try downloading it again.".to_string();
    let tail = b.len().saturating_sub(66_000);
    let end = b[tail..].windows(4).rposition(|w| w == [0x50, 0x4B, 5, 6]).map(|p| p + tail).ok_or_else(bad)?;
    let (count, mut at) = (u16_at(b, end + 10).ok_or_else(bad)?, u32_at(b, end + 16).ok_or_else(bad)?);
    let mut out = Vec::new();
    for _ in 0..count {
        if b.get(at..at + 4) != Some(&[0x50, 0x4B, 1, 2]) {
            return Err(bad());
        }
        let g = |i| u16_at(b, at + i).ok_or_else(bad);
        let (flags, method, nlen, elen, clen) = (g(8)?, g(10)?, g(28)?, g(30)?, g(32)?);
        let (packed, size, local) = (
            u32_at(b, at + 20).ok_or_else(bad)?,
            u32_at(b, at + 24).ok_or_else(bad)?,
            u32_at(b, at + 42).ok_or_else(bad)?,
        );
        let name = String::from_utf8_lossy(b.get(at + 46..at + 46 + nlen).ok_or_else(bad)?).into_owned();
        at += 46 + nlen + elen + clen;
        if name.ends_with('/') || !want(&name) {
            continue;
        }
        if flags & 1 == 1 {
            return Err("That ZIP file is password-protected. Unzip it first, then add the files.".into());
        }
        if packed == 0xFFFF_FFFF || size > LIMIT {
            return Err(format!("{name} is too large to unpack here. Unzip it first, then add the file."));
        }
        let start = local + 30 + u16_at(b, local + 26).ok_or_else(bad)? + u16_at(b, local + 28).ok_or_else(bad)?;
        let raw = b.get(start..start + packed).ok_or_else(bad)?;
        out.push((
            name,
            match method {
                0 => raw.to_vec(),
                8 => miniz_oxide::inflate::decompress_to_vec_with_limit(raw, LIMIT).map_err(|_| bad())?,
                _ => return Err(
                    "That ZIP file uses a compression method browsers can't read. Unzip it first, then add the files."
                        .into(),
                ),
            },
        ));
    }
    Ok(out)
}

pub fn gunzip(b: &[u8]) -> Result<Vec<u8>, String> {
    let bad = || "That .gz file is damaged.".to_string();
    let flags = *b.get(3).ok_or_else(bad)?;
    let mut i = 10;
    if flags & 4 != 0 {
        i += 2 + u16_at(b, i).ok_or_else(bad)?;
    }
    for bit in [8, 16] {
        if flags & bit != 0 {
            i += b.get(i..).ok_or_else(bad)?.iter().position(|x| *x == 0).ok_or_else(bad)? + 1;
        }
    }
    if flags & 2 != 0 {
        i += 2;
    }
    miniz_oxide::inflate::decompress_to_vec_with_limit(b.get(i..).ok_or_else(bad)?, LIMIT).map_err(|_| bad())
}

/// A plain ZIP with no compression: images are already compressed and text is small.
pub fn write(files: &[(String, &[u8])]) -> Vec<u8> {
    let (mut out, mut dir) = (Vec::new(), Vec::new());
    for (name, data) in files {
        let at = out.len() as u32;
        let mut h = Vec::new();
        for x in [20u16, 0x0800, 0, 0, 0x5A21] {
            h.extend(x.to_le_bytes());
        }
        for x in [crc32(data), data.len() as u32, data.len() as u32] {
            h.extend(x.to_le_bytes());
        }
        h.extend((name.len() as u16).to_le_bytes());
        h.extend(0u16.to_le_bytes());
        out.extend([0x50, 0x4B, 3, 4]);
        out.extend(&h);
        out.extend(name.as_bytes());
        out.extend(*data);
        dir.extend([0x50, 0x4B, 1, 2, 20, 0]);
        dir.extend(&h);
        dir.extend([0u8; 10]);
        dir.extend(at.to_le_bytes());
        dir.extend(name.as_bytes());
    }
    let (at, len, n) = (out.len() as u32, dir.len() as u32, files.len() as u16);
    out.extend(dir);
    out.extend([0x50, 0x4B, 5, 6, 0, 0, 0, 0]);
    out.extend(n.to_le_bytes());
    out.extend(n.to_le_bytes());
    out.extend(len.to_le_bytes());
    out.extend(at.to_le_bytes());
    out.extend([0, 0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        let z = write(&[("a.txt".into(), b"hello"), ("dir/b.csv".into(), "x,é".as_bytes())]);
        let r = read(&z, |n| n.ends_with(".csv")).unwrap();
        assert_eq!(r, [("dir/b.csv".to_string(), "x,é".as_bytes().to_vec())]);
        assert_eq!(crc32(b"123456789"), 0xCBF43926);
        assert!(read(&z[..z.len() - 30], |_| true).is_err());
        assert!(read(b"PK", |_| true).is_err());
        assert!(gunzip(&[0x1f, 0x8b]).is_err());
    }
}
