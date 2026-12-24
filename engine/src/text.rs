//! Text handling: tokens, stems, markup removal, dates, and scrubbing.

/// A word in a piece of text, with byte offsets so callers can highlight it.
#[derive(Clone, Debug, PartialEq)]
pub struct Token {
    pub text: String,
    pub start: usize,
    pub end: usize,
    /// True when the token starts a sentence or line.
    pub first: bool,
    /// True when the original word started with a capital letter.
    pub capital: bool,
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF)
}

/// Letters, digits, and the vowel signs and joiners Indic scripts need inside a word.
fn is_word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c as u32, 0x0900..=0x0DFF | 0x0300..=0x036F | 0x200C..=0x200D)
}

pub fn tokenize(s: &str) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::with_capacity(s.len() / 6 + 1);
    let mut it = s.char_indices().peekable();
    let mut first = true;
    while let Some((i, c)) = it.next() {
        if is_cjk(c) {
            out.push(Token { text: c.to_string(), start: i, end: i + c.len_utf8(), first, capital: false });
            first = false;
            continue;
        }
        // "$20" becomes the single token "$#", so price talk can be matched.
        if matches!(c, '$' | '€' | '£' | '₹') {
            if it.peek().is_some_and(|(_, d)| d.is_ascii_digit()) {
                let mut end = i + c.len_utf8();
                while let Some(&(j, d)) = it.peek() {
                    if d.is_ascii_digit() || matches!(d, '.' | ',') {
                        end = j + 1;
                        it.next();
                    } else {
                        break;
                    }
                }
                while end > i && matches!(s.as_bytes()[end - 1], b'.' | b',') {
                    end -= 1;
                }
                out.push(Token { text: "$#".into(), start: i, end, first, capital: false });
                first = false;
            }
            continue;
        }
        if is_word(c) {
            let capital = c.is_uppercase();
            let mut text = String::new();
            text.extend(c.to_lowercase());
            let mut end = i + c.len_utf8();
            while let Some(&(j, d)) = it.peek() {
                if is_word(d) && !is_cjk(d) {
                    text.extend(d.to_lowercase());
                    end = j + d.len_utf8();
                    it.next();
                } else if matches!(d, '\'' | '’' | '+' | '#' | '.') {
                    // Keep "don't", "c++", "c#" and "node.js" whole; drop trailing punctuation.
                    let mut ahead = it.clone();
                    ahead.next();
                    let next = ahead.peek().map(|&(_, n)| n);
                    let joins = next.is_some_and(|n| is_word(n) && !is_cjk(n));
                    match d {
                        '\'' | '’' if joins => text.push('\''),
                        '.' if joins && next.is_some_and(|n| n.is_ascii_lowercase() || n.is_ascii_digit()) => {
                            text.push('.')
                        }
                        '+' | '#' if text.len() <= 2 => text.push(d),
                        _ => break,
                    }
                    end = j + d.len_utf8();
                    it.next();
                } else {
                    break;
                }
            }
            out.push(Token { text, start: i, end, first, capital });
            first = false;
        } else if matches!(c, '.' | '!' | '?' | '\n' | ':' | '•' | '"' | '“' | '(') {
            first = true;
        }
    }
    out
}

/// The Porter stemmer, for English. Other scripts pass through unchanged.
pub fn stem(word: &str) -> String {
    let w = word.strip_suffix("'s").unwrap_or(word);
    if w.len() < 4 || !w.bytes().all(|b| b.is_ascii_lowercase()) {
        return w.to_string();
    }
    let mut b: Vec<u8> = w.as_bytes().to_vec();

    fn cons(b: &[u8], i: usize) -> bool {
        match b[i] {
            b'a' | b'e' | b'i' | b'o' | b'u' => false,
            b'y' => i == 0 || !cons(b, i - 1),
            _ => true,
        }
    }
    fn measure(b: &[u8]) -> usize {
        let (mut n, mut prev_vowel) = (0, false);
        for i in 0..b.len() {
            let c = cons(b, i);
            if c && prev_vowel {
                n += 1;
            }
            prev_vowel = !c;
        }
        n
    }
    fn has_vowel(b: &[u8]) -> bool {
        (0..b.len()).any(|i| !cons(b, i))
    }
    fn double(b: &[u8]) -> bool {
        let n = b.len();
        n >= 2 && b[n - 1] == b[n - 2] && cons(b, n - 1)
    }
    fn cvc(b: &[u8]) -> bool {
        let n = b.len();
        n >= 3 && cons(b, n - 3) && !cons(b, n - 2) && cons(b, n - 1) && !matches!(b[n - 1], b'w' | b'x' | b'y')
    }
    fn swap(b: &mut Vec<u8>, list: &[(&str, &str)], min: usize) -> bool {
        for (suf, rep) in list {
            if b.ends_with(suf.as_bytes()) {
                let keep = b.len() - suf.len();
                if measure(&b[..keep]) > min {
                    b.truncate(keep);
                    b.extend_from_slice(rep.as_bytes());
                }
                return true;
            }
        }
        false
    }

    if b.ends_with(b"sses") || b.ends_with(b"ies") {
        let n = b.len() - 2;
        b.truncate(n);
    } else if b.ends_with(b"s") && !b.ends_with(b"ss") {
        b.pop();
    }

    if b.ends_with(b"eed") {
        if measure(&b[..b.len() - 3]) > 0 {
            b.pop();
        }
    } else {
        let cut = if b.ends_with(b"ed") && has_vowel(&b[..b.len() - 2]) {
            2
        } else if b.ends_with(b"ing") && has_vowel(&b[..b.len() - 3]) {
            3
        } else {
            0
        };
        if cut > 0 {
            let n = b.len() - cut;
            b.truncate(n);
            if b.ends_with(b"at") || b.ends_with(b"bl") || b.ends_with(b"iz") {
                b.push(b'e');
            } else if double(&b) && !matches!(b[b.len() - 1], b'l' | b's' | b'z') {
                b.pop();
            } else if measure(&b) == 1 && cvc(&b) {
                b.push(b'e');
            }
        }
    }
    if b.ends_with(b"y") && has_vowel(&b[..b.len() - 1]) {
        let n = b.len();
        b[n - 1] = b'i';
    }

    swap(
        &mut b,
        &[
            ("ational", "ate"),
            ("tional", "tion"),
            ("enci", "ence"),
            ("anci", "ance"),
            ("izer", "ize"),
            ("bli", "ble"),
            ("alli", "al"),
            ("entli", "ent"),
            ("eli", "e"),
            ("ousli", "ous"),
            ("ization", "ize"),
            ("ation", "ate"),
            ("ator", "ate"),
            ("alism", "al"),
            ("iveness", "ive"),
            ("fulness", "ful"),
            ("ousness", "ous"),
            ("aliti", "al"),
            ("iviti", "ive"),
            ("biliti", "ble"),
            ("logi", "log"),
        ],
        0,
    );
    swap(
        &mut b,
        &[("icate", "ic"), ("ative", ""), ("alize", "al"), ("iciti", "ic"), ("ical", "ic"), ("ful", ""), ("ness", "")],
        0,
    );
    if b.ends_with(b"ion") {
        let k = b.len() - 3;
        if k > 0 && matches!(b[k - 1], b's' | b't') && measure(&b[..k]) > 1 {
            b.truncate(k);
        }
    } else {
        swap(
            &mut b,
            &[
                ("al", ""),
                ("ance", ""),
                ("ence", ""),
                ("er", ""),
                ("ic", ""),
                ("able", ""),
                ("ible", ""),
                ("ant", ""),
                ("ement", ""),
                ("ment", ""),
                ("ent", ""),
                ("ou", ""),
                ("ism", ""),
                ("ate", ""),
                ("iti", ""),
                ("ous", ""),
                ("ive", ""),
                ("ize", ""),
            ],
            1,
        );
    }
    if b.ends_with(b"e") {
        let k = b.len() - 1;
        let m = measure(&b[..k]);
        if m > 1 || (m == 1 && !cvc(&b[..k])) {
            b.truncate(k);
        }
    }
    if double(&b) && b.ends_with(b"l") && measure(&b) > 1 {
        b.pop();
    }
    String::from_utf8(b).unwrap_or_else(|_| w.to_string())
}

pub fn fold(s: &str) -> String {
    s.replace('’', "'").to_lowercase()
}

// ---------------------------------------------------------------- entities and markup

fn entity(name: &str) -> Option<char> {
    if let Some(n) = name.strip_prefix('#') {
        let code = match n.strip_prefix(['x', 'X']) {
            Some(h) => u32::from_str_radix(h, 16).ok()?,
            None => n.parse().ok()?,
        };
        return char::from_u32(code).filter(|c| *c == '\n' || *c == '\t' || !c.is_control());
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "mdash" => '—',
        "ndash" => '–',
        "hellip" => '…',
        "rsquo" => '’',
        "lsquo" => '‘',
        "ldquo" => '“',
        "rdquo" => '”',
        "bull" => '•',
        "middot" => '·',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "deg" => '°',
        "euro" => '€',
        "pound" => '£',
        "times" => '×',
        "eacute" => 'é',
        _ => return None,
    })
}

pub fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let end = rest.char_indices().take(12).find(|(_, c)| *c == ';').map(|(i, _)| i);
        match end.and_then(|e| entity(&rest[1..e]).map(|c| (c, e))) {
            Some((c, e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Characters that are invisible on screen but still reach a language model.
/// They are the usual way to hide instructions inside ordinary-looking text.
fn is_hidden(c: char) -> bool {
    matches!(c as u32, 0x00AD | 0x200B | 0x200E..=0x200F | 0x202A..=0x202E | 0x2060..=0x206F | 0xFEFF | 0xFFF9..=0xFFFB | 0xE0000..=0xE0FFF)
        || (c.is_control() && c != '\n' && c != '\t')
}

pub fn has_hidden(s: &str) -> bool {
    s.chars().any(|c| (0xE0000..=0xE0FFF).contains(&(c as u32)) || matches!(c as u32, 0x202A..=0x202E))
}

/// Trim lines, collapse blank runs, and drop hidden characters.
pub fn tidy(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut blanks = 0;
    for line in s.lines() {
        let line: String = line.chars().filter(|c| !is_hidden(*c)).collect();
        let line = line.trim();
        if line.is_empty() {
            blanks += 1;
            continue;
        }
        if !out.is_empty() {
            out.push_str(if blanks > 0 { "\n\n" } else { "\n" });
        }
        blanks = 0;
        out.push_str(line);
    }
    out
}

fn push_link(links: &mut Vec<String>, url: &str) {
    let url = url.trim().trim_end_matches(['.', ',', ')', ']', '!', '?', ';', ':', '\'', '"', '*']);
    if (url.starts_with("http://") || url.starts_with("https://"))
        && url.len() < 500
        && !links.iter().any(|l| l == url)
        && links.len() < 40
    {
        links.push(url.to_string());
    }
}

/// Turn Markdown into plain text and collect the links it contained.
pub fn from_markdown(s: &str) -> (String, Vec<String>) {
    let s = unescape(s);
    let mut links = Vec::new();
    let mut out = String::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'\\' if i + 1 < b.len() && b[i + 1].is_ascii_punctuation() => {
                out.push(b[i + 1] as char);
                i += 2;
            }
            b'[' => {
                // [text](url)
                let close = s[i..].find("](").map(|p| i + p).filter(|p| p - i < 400 && !s[i..*p].contains('\n'));
                let end = close.and_then(|c| s[c + 2..].find(')').map(|p| c + 2 + p));
                if let (Some(c), Some(e)) = (close, end) {
                    push_link(&mut links, s[c + 2..e].split_whitespace().next().unwrap_or(""));
                    out.push_str(s[i + 1..c].trim_start_matches('['));
                    i = e + 1;
                } else {
                    out.push('[');
                    i += 1;
                }
            }
            b'h' if s[i..].starts_with("http://") || s[i..].starts_with("https://") => {
                let len = s[i..]
                    .find(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | ')' | ']' | '"'))
                    .unwrap_or(s.len() - i);
                push_link(&mut links, &s[i..i + len]);
                out.push_str(&s[i..i + len]);
                i += len;
            }
            b'*' | b'`' => i += 1,
            b'~' if b.get(i + 1) == Some(&b'~') => i += 2,
            b'_' => {
                // Underscores inside words (snake_case) stay; emphasis marks go.
                let before = i > 0 && b[i - 1].is_ascii_alphanumeric();
                let after = b.get(i + 1).is_some_and(|c| c.is_ascii_alphanumeric());
                if before && after {
                    out.push('_');
                }
                i += 1;
            }
            b'#' if i == 0 || b[i - 1] == b'\n' => {
                while i < b.len() && b[i] == b'#' {
                    i += 1;
                }
            }
            _ => {
                let c = s[i..].chars().next().unwrap();
                out.push(c);
                i += c.len_utf8();
            }
        }
    }
    (tidy(&out), links)
}

/// Turn an HTML fragment into plain text and collect its links.
pub fn from_html(s: &str) -> (String, Vec<String>) {
    let mut out = String::with_capacity(s.len());
    let mut links = Vec::new();
    let mut quote = 0usize;
    for ev in Html::new(s) {
        match ev {
            Ev::Open { name, attrs, .. } => match name.as_str() {
                "br" => out.push('\n'),
                "p" | "div" | "pre" | "ul" | "ol" | "tr" | "h1" | "h2" | "h3" | "h4" => {
                    out.push_str("\n\n");
                    if quote > 0 {
                        out.push_str("> ");
                    }
                }
                "blockquote" => {
                    quote += 1;
                    out.push_str("\n\n> ");
                }
                "li" => out.push_str("\n- "),
                "a" => {
                    if let Some(h) = attr(&attrs, "href") {
                        push_link(&mut links, h);
                    }
                }
                _ => {}
            },
            Ev::Close(n) => match n.as_str() {
                "blockquote" => {
                    quote = quote.saturating_sub(1);
                    out.push_str("\n\n");
                }
                "p" | "div" | "pre" | "li" => out.push('\n'),
                _ => {}
            },
            Ev::Text(t) => out.push_str(&t),
        }
    }
    let text = tidy(&out).lines().filter(|l| !matches!(l.trim(), ">" | "-")).collect::<Vec<_>>().join("\n");
    for word in text.split_whitespace() {
        if word.starts_with("http") {
            push_link(&mut links, word);
        }
    }
    (tidy(&text), links)
}

// ---------------------------------------------------------------- a small, forgiving HTML reader

pub enum Ev {
    Open { name: String, attrs: Vec<(String, String)>, empty: bool },
    Close(String),
    Text(String),
}

pub fn attr<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

pub fn has_class(attrs: &[(String, String)], class: &str) -> bool {
    attr(attrs, "class").is_some_and(|c| c.split_whitespace().any(|x| x == class))
}

pub struct Html<'a> {
    s: &'a str,
    i: usize,
    raw: Option<&'static str>,
}

impl<'a> Html<'a> {
    pub fn new(s: &'a str) -> Self {
        Html { s, i: 0, raw: None }
    }
}

pub fn is_void(name: &str) -> bool {
    matches!(
        name,
        "br" | "img"
            | "hr"
            | "input"
            | "meta"
            | "link"
            | "source"
            | "area"
            | "base"
            | "col"
            | "embed"
            | "track"
            | "wbr"
    )
}

impl Iterator for Html<'_> {
    type Item = Ev;
    fn next(&mut self) -> Option<Ev> {
        loop {
            let rest = &self.s[self.i..];
            if rest.is_empty() {
                return None;
            }
            if let Some(tag) = self.raw.take() {
                // Skip everything inside <script>, <style> and friends.
                let end = find_ci(rest, &format!("</{tag}")).unwrap_or(rest.len());
                self.i += end;
                continue;
            }
            if !rest.starts_with('<') {
                let end = rest.find('<').unwrap_or(rest.len());
                self.i += end;
                return Some(Ev::Text(unescape(&rest[..end])));
            }
            if let Some(r) = rest.strip_prefix("<!--") {
                self.i += r.find("-->").map(|p| p + 7).unwrap_or(rest.len());
                continue;
            }
            if rest.starts_with("<!") || rest.starts_with("<?") {
                self.i += rest.find('>').map(|p| p + 1).unwrap_or(rest.len());
                continue;
            }
            let closing = rest.starts_with("</");
            let start = if closing { 2 } else { 1 };
            if !rest[start..].starts_with(|c: char| c.is_ascii_alphabetic()) {
                self.i += 1;
                return Some(Ev::Text("<".into()));
            }
            let b = rest.as_bytes();
            let mut p = start;
            while p < b.len() && !b[p].is_ascii_whitespace() && b[p] != b'>' && b[p] != b'/' {
                p += 1;
            }
            let name = rest[start..p].to_ascii_lowercase();
            let mut attrs = Vec::new();
            let mut empty = false;
            loop {
                while p < b.len() && (b[p].is_ascii_whitespace() || b[p] == b'/') {
                    empty = b[p] == b'/';
                    p += 1;
                }
                if p >= b.len() {
                    break;
                }
                if b[p] == b'>' {
                    p += 1;
                    break;
                }
                let k0 = p;
                while p < b.len() && !b[p].is_ascii_whitespace() && !matches!(b[p], b'=' | b'>' | b'/') {
                    p += 1;
                }
                if p == k0 {
                    p += 1;
                    continue;
                }
                let key = rest.get(k0..p).unwrap_or("").to_ascii_lowercase();
                while p < b.len() && b[p].is_ascii_whitespace() {
                    p += 1;
                }
                let mut val = String::new();
                if p < b.len() && b[p] == b'=' {
                    p += 1;
                    while p < b.len() && b[p].is_ascii_whitespace() {
                        p += 1;
                    }
                    if p < b.len() && (b[p] == b'"' || b[p] == b'\'') {
                        let q = b[p];
                        p += 1;
                        let v0 = p;
                        while p < b.len() && b[p] != q {
                            p += 1;
                        }
                        val = unescape(rest.get(v0..p).unwrap_or(""));
                        p = (p + 1).min(b.len());
                    } else {
                        let v0 = p;
                        while p < b.len() && !b[p].is_ascii_whitespace() && b[p] != b'>' {
                            p += 1;
                        }
                        val = unescape(rest.get(v0..p).unwrap_or(""));
                    }
                }
                empty = false;
                attrs.push((key, val));
            }
            self.i += p;
            if closing {
                return Some(Ev::Close(name));
            }
            for raw in ["script", "style", "noscript", "svg", "template"] {
                if name == raw && !empty {
                    self.raw = Some(raw);
                }
            }
            // <template shadowrootmode> holds page chrome, never the text people wrote.
            return Some(Ev::Open { empty: empty || is_void(&name), name, attrs });
        }
    }
}

fn find_ci(hay: &str, needle: &str) -> Option<usize> {
    let (h, n) = (hay.as_bytes(), needle.as_bytes());
    if n.is_empty() || h.len() < n.len() {
        return None;
    }
    (0..=h.len() - n.len()).find(|&i| h[i..i + n.len()].eq_ignore_ascii_case(n))
}

// ---------------------------------------------------------------- dates

pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

pub fn civil(ts: i64) -> (i64, i64, i64) {
    let z = ts.div_euclid(86400) + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

pub fn ymd(ts: i64) -> String {
    if ts <= 0 {
        return "undated".into();
    }
    let (y, m, d) = civil(ts);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Accepts epoch seconds or milliseconds, and dates like 2025, 2025-03, 2025-03-09T10:00:00.5+0530.
pub fn parse_date(s: &str) -> Option<i64> {
    let s = s.trim();
    if let Ok(n) = s.parse::<f64>() {
        if n > 1e11 {
            return Some((n / 1000.0) as i64);
        }
        if n > 1e8 {
            return Some(n as i64);
        }
        if !(1990.0..=2100.0).contains(&n) {
            return None;
        }
    }
    let num = |r: std::ops::Range<usize>| s.get(r).and_then(|x| x.parse::<i64>().ok());
    let y = num(0..4)?;
    if !(1990..=2100).contains(&y) {
        return None;
    }
    if s.len() > 4 && !matches!(s.as_bytes()[4], b'-' | b'/') {
        return None;
    }
    let m = num(5..7).unwrap_or(1);
    let d = num(8..10).unwrap_or(1);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let mut t = days_from_civil(y, m, d) * 86400;
    if let (Some(h), Some(mi)) = (num(11..13), num(14..16)) {
        t += h * 3600 + mi * 60 + num(17..19).unwrap_or(0);
        if let Some(p) = s[16..].rfind(['+', '-']) {
            let z: String = s[16 + p + 1..].chars().filter(|c| c.is_ascii_digit()).collect();
            if z.len() >= 4 {
                let off = z[..2].parse::<i64>().unwrap_or(0) * 3600 + z[2..4].parse::<i64>().unwrap_or(0) * 60;
                t += if s.as_bytes()[16 + p] == b'+' { -off } else { off };
            }
        }
    }
    Some(t)
}

pub fn clock(sec: f64) -> String {
    let s = sec.max(0.0) as u64;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
    } else {
        format!("{}:{:02}", s / 60, s % 60)
    }
}

// ---------------------------------------------------------------- scrubbing

/// Replace email addresses, phone numbers and @/u/ handles. Used before anything leaves the app.
pub fn scrub(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for (i, piece) in s.split_inclusive(char::is_whitespace).enumerate() {
        let word = piece.trim_end();
        let tail = &piece[word.len()..];
        let core = word.trim_matches(|c: char| !c.is_alphanumeric() && !matches!(c, '@' | '/' | '+' | '_' | '-'));
        let lower = core.to_ascii_lowercase();
        let digits = core.chars().filter(|c| c.is_ascii_digit()).count();
        let email = core.find('@').is_some_and(|p| p > 0 && core[p..].contains('.'));
        let handle = (core.starts_with('@') && core.len() > 2)
            || lower.starts_with("u/")
            || lower.starts_with("/u/")
            || lower.starts_with("/user/");
        let phone = (9..=15).contains(&digits)
            && !core.contains("://")
            && core.chars().all(|c| c.is_ascii_digit() || matches!(c, '+' | '-' | '(' | ')' | '.'))
            && (core.starts_with('+') || core.contains('-') || digits == 10);
        let _ = i;
        let label = if email {
            Some("[email]")
        } else if handle {
            Some("[user]")
        } else if phone {
            Some("[phone]")
        } else {
            None
        };
        match label {
            Some(l) if !core.is_empty() => out.push_str(&word.replacen(core, l, 1)),
            _ => out.push_str(word),
        }
        out.push_str(tail);
    }
    out
}

/// A cautious estimate: most tokenizers land at or a little under this for English prose.
pub fn estimate_tokens(s: &str) -> usize {
    let (mut ascii, mut other) = (0usize, 0usize);
    for c in s.chars() {
        if c.is_ascii() {
            ascii += 1
        } else {
            other += 1
        }
    }
    (ascii as f64 / 3.8 + other as f64 * 1.1).ceil() as usize
}

pub fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let cut: String = s.chars().take(max).collect();
    let cut = match cut.rfind(char::is_whitespace) {
        Some(p) if p > max / 2 => cut[..p].to_string(),
        _ => cut,
    };
    format!("{}…", cut.trim_end_matches([',', '.', ';', ':', ' ']))
}

/// The sentence around a byte offset, widened a little when it is very short.
pub fn sentence_at(s: &str, at: usize, max: usize) -> (usize, usize) {
    let at = at.min(s.len());
    let stop = |i: usize, c: char| {
        c == '\n'
            || (matches!(c, '.' | '!' | '?' | '…')
                && s[i + c.len_utf8()..].starts_with(|n: char| n.is_whitespace() || matches!(n, '"' | ')' | '”')))
    };
    let mut start = 0;
    for (i, c) in s[..at].char_indices() {
        if stop(i, c) {
            start = i + c.len_utf8();
        }
    }
    let mut end = s.len();
    for (i, c) in s[at..].char_indices() {
        if stop(at + i, c) {
            end = at + i + if c == '\n' { 0 } else { c.len_utf8() };
            break;
        }
    }
    // Pull in the next sentence when this one alone says too little.
    if end - start < 60 && end < s.len() && !s[end..].starts_with('\n') {
        for (i, c) in s[end..].char_indices().skip(1) {
            if stop(end + i, c) {
                end = end + i + if c == '\n' { 0 } else { c.len_utf8() };
                break;
            }
            if end + i + 1 >= s.len() {
                end = s.len();
                break;
            }
        }
    }
    while start < at && s[start..].starts_with(char::is_whitespace) {
        start += s[start..].chars().next().unwrap().len_utf8();
    }
    if end - start > max {
        // Too long to quote whole: keep a window around the hit.
        let mut a = at.saturating_sub(max / 3).max(start);
        while !s.is_char_boundary(a) {
            a -= 1;
        }
        if a > start {
            if let Some(p) = s[a..at].find(char::is_whitespace) {
                a += p + 1;
            }
        }
        let mut e = (a + max).min(end);
        while !s.is_char_boundary(e) {
            e -= 1;
        }
        if e < end {
            if let Some(p) = s[at.max(a)..e].rfind(char::is_whitespace) {
                e = at.max(a) + p;
            }
        }
        return (a, e);
    }
    (start, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_keep_contractions_prices_and_tech_names() {
        let t: Vec<String> =
            tokenize("Don’t pay $19.99. C++ and Node.js beat C#, right?").into_iter().map(|t| t.text).collect();
        assert_eq!(t, ["don't", "pay", "$#", "c++", "and", "node.js", "beat", "c#", "right"]);
    }

    #[test]
    fn tokens_handle_hindi_and_japanese() {
        assert_eq!(tokenize("यह ऐप बहुत अच्छा है").len(), 5);
        assert_eq!(tokenize("同期が遅い").len(), 5);
    }

    #[test]
    fn stems_match_related_words() {
        assert_eq!(stem("syncing"), stem("syncs"));
        assert_eq!(stem("subscriptions"), stem("subscription"));
        assert_eq!(stem("frustrating"), stem("frustrated"));
        assert_eq!(stem("bus"), "bus");
    }

    #[test]
    fn markdown_becomes_text_with_links() {
        let (t, l) = from_markdown(
            "## Hi\n**Try** [Logseq](https://logseq.com) &amp; see https://a.io/x.\n\n\n\nsnake_case _ok_",
        );
        assert_eq!(t, "Hi\nTry Logseq & see https://a.io/x.\n\nsnake_case ok");
        assert_eq!(l, ["https://logseq.com", "https://a.io/x"]);
    }

    #[test]
    fn html_becomes_text() {
        let (t, l) = from_html(
            "I agree.<p>See <a href=\"https:&#x2F;&#x2F;x.org\">this</a> &amp; that<script>evil()</script></p>",
        );
        assert_eq!(t, "I agree.\n\nSee this & that");
        assert_eq!(l, ["https://x.org"]);
    }

    #[test]
    fn broken_html_never_panics() {
        for s in ["<", "<a", "<a href", "<a href=", "<a href='x", "</", "<!--", "<é>", "a<b>c</b", "<p class=é>é"] {
            let _ = from_html(s);
        }
    }

    #[test]
    fn dates_round_trip() {
        assert_eq!(parse_date("2024-05-01T12:00:00.000000+0000"), Some(1714564800));
        assert_eq!(parse_date("2024-05-01T17:30:00+05:30"), Some(1714564800));
        assert_eq!(parse_date("2024-05-01 12:00:00 UTC"), Some(1714564800));
        assert_eq!(parse_date("1714564800000"), Some(1714564800));
        assert_eq!(ymd(1714564800), "2024-05-01");
        assert_eq!(ymd(951782400), "2000-02-29");
        assert_eq!(parse_date("nope"), None);
    }

    #[test]
    fn scrub_removes_contact_details_but_not_links() {
        assert_eq!(
            scrub("mail a.b@c.com or u/bob, call +91-98765-43210 (@jane)"),
            "mail [email] or [user], call [phone] ([user])"
        );
        assert_eq!(scrub("see https://x.com/a in 2024, 1000000 users"), "see https://x.com/a in 2024, 1000000 users");
    }

    #[test]
    fn hidden_characters_are_dropped() {
        assert_eq!(tidy("he\u{200B}llo\u{E0041} \u{202E}x"), "hello x");
    }

    #[test]
    fn sentences_are_found() {
        let s = "First one. The sync is broken again and I hate it! Next.";
        let (a, b) = sentence_at(s, 20, 300);
        assert_eq!(&s[a..b], "The sync is broken again and I hate it! Next.");
        let long = "word ".repeat(400);
        let (a, b) = sentence_at(&long, 900, 200);
        assert!(b - a <= 200 && b > a);
    }
}
