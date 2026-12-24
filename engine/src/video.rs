//! Picking the frames of a video where the picture really changed.

const W: usize = 64;
const H: usize = 36;

#[derive(Default)]
pub struct Watcher {
    kept: Vec<u8>,
    last: Vec<u8>,
    waiting: u32,
}

/// Shrink a frame to a small grid of brightness values.
fn shrink(rgba: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; W * H];
    for gy in 0..H {
        for gx in 0..W {
            let (x0, x1) = (gx * w / W, ((gx + 1) * w / W).max(gx * w / W + 1).min(w));
            let (y0, y1) = (gy * h / H, ((gy + 1) * h / H).max(gy * h / H + 1).min(h));
            let (mut sum, mut n) = (0u32, 0u32);
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * w + x) * 4;
                    sum += (rgba[i] as u32 * 54 + rgba[i + 1] as u32 * 183 + rgba[i + 2] as u32 * 19) >> 8;
                    n += 1;
                }
            }
            out[gy * W + gx] = (sum / n.max(1)) as u8;
        }
    }
    out
}

/// Share of the picture that changed by a visible amount.
fn changed(a: &[u8], b: &[u8]) -> f32 {
    a.iter().zip(b).filter(|(x, y)| x.abs_diff(**y) > 16).count() as f32 / a.len() as f32
}

impl Watcher {
    /// Feed one sampled frame. Returns whether to keep it, and how different it was.
    ///
    /// A change is only kept once the picture settles, so a crossfade or a scroll
    /// gives one clean frame of the result instead of several blurred ones.
    pub fn feed(&mut self, rgba: &[u8], w: usize, h: usize, threshold: f32) -> Result<(bool, f32), String> {
        if w < 2 || h < 2 || w > 8192 || h > 8192 || rgba.len() < w * h * 4 {
            return Err("The video frame was empty.".into());
        }
        let now = shrink(rgba, w, h);
        let blank = now.iter().all(|x| x.abs_diff(now[0]) < 6);
        if self.kept.is_empty() {
            self.last = now.clone();
            if blank {
                return Ok((false, 0.0));
            }
            self.kept = now;
            return Ok((true, 1.0));
        }
        let diff = changed(&self.kept, &now);
        let moving = changed(&self.last, &now) > threshold / 3.0;
        self.last = now.clone();
        if diff < threshold || blank {
            self.waiting = 0;
            return Ok((false, diff));
        }
        self.waiting += 1;
        if moving && self.waiting < 4 {
            return Ok((false, diff));
        }
        self.waiting = 0;
        self.kept = now;
        Ok((true, diff))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(f: impl Fn(usize, usize) -> u8) -> Vec<u8> {
        let mut v = Vec::new();
        for y in 0..90 {
            for x in 0..160 {
                let c = f(x, y);
                v.extend([c, c, c, 255]);
            }
        }
        v
    }

    #[test]
    fn keeps_new_slides_once() {
        let mut w = Watcher::default();
        let black = frame(|_, _| 0);
        let a = frame(|x, _| if x < 80 { 200 } else { 20 });
        let b = frame(|_, y| if y < 45 { 200 } else { 20 });
        let mix = |p: u32| {
            frame(move |x, y| {
                ((if x < 80 { 200 } else { 20 }) * (4 - p) / 4 + (if y < 45 { 200 } else { 20 }) * p / 4) as u8
            })
        };
        let mut go = |f: &Vec<u8>| w.feed(f, 160, 90, 0.1).unwrap().0;
        assert!(!go(&black));
        assert!(go(&a));
        assert!(!go(&a));
        // A crossfade gives one frame, after it settles.
        assert_eq!([go(&mix(1)), go(&mix(2)), go(&mix(3))].iter().filter(|x| **x).count(), 0);
        assert!(go(&b) || go(&b));
        assert!(!go(&b));
    }

    #[test]
    fn small_noise_is_ignored() {
        let mut w = Watcher::default();
        assert!(w.feed(&frame(|x, y| ((x * 7 + y * 3) % 200) as u8), 160, 90, 0.1).unwrap().0);
        assert!(!w.feed(&frame(|x, y| ((x * 7 + y * 3) % 200) as u8 + 4), 160, 90, 0.1).unwrap().0);
        assert!(w.feed(&[0; 4], 160, 90, 0.1).is_err());
    }
}
