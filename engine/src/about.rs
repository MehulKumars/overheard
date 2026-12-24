//! What a search was about. Search services match loosely ("handshake ai" brings back posts on network
//! handshakes and on AI), so every item is checked here: does it name the thing, only relate to it, or neither?

use crate::doc::Doc;
use crate::index::Mark;
use crate::text::{stem, tokenize, Token};
use crate::words::Words;
use std::collections::{HashMap, HashSet};

pub const NAMED: u8 = 2;
pub const RELATED: u8 = 1;

struct Name {
    stems: Vec<String>,
    /// The words that carry meaning, for looser matches.
    core: Vec<String>,
    /// "handshakeai", so HandshakeAI, #handshakeai and r/joinhandshakeai all count.
    glued: String,
    /// "HAI" typed in capitals means the initials, not the Hindi word "hai".
    initials: Option<String>,
}

pub struct About {
    names: Vec<Name>,
}

fn glue(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Capitals mean nothing in a line that is all capitals.
fn shouted(text: &str, t: &[Token], i: usize) -> bool {
    let mut near = [i.checked_sub(1), Some(i + 1)].into_iter().flatten().filter_map(|j| t.get(j)).peekable();
    near.peek().is_some()
        && near.all(|x| {
            let w = &text[x.start..x.end];
            w.chars().any(char::is_alphabetic) && !w.chars().any(char::is_lowercase)
        })
}

/// "Handshake AI or HAI" and "Handshake AI, HAI" are two names for one thing.
pub fn alternatives(s: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut quoted = false;
    for w in s.replace(['“', '”'], "\"").split_whitespace() {
        if !quoted && (w.eq_ignore_ascii_case("or") || w == "|") {
            out.push(String::new());
            continue;
        }
        quoted ^= w.matches('"').count() % 2 == 1;
        let ends = !quoted && w.ends_with(',');
        let last = out.last_mut().unwrap();
        if !last.is_empty() {
            last.push(' ');
        }
        last.push_str(w.trim_end_matches(',').trim_matches('"'));
        if ends {
            out.push(String::new());
        }
    }
    out.retain(|x| !x.trim().is_empty());
    out
}

impl About {
    pub fn parse(s: &str, words: &Words) -> About {
        let names = alternatives(s)
            .iter()
            .filter_map(|a| {
                let t = tokenize(a);
                if t.is_empty() {
                    return None;
                }
                let stems: Vec<String> = t.iter().map(|x| stem(&x.text)).collect();
                let mut core: Vec<String> =
                    t.iter().filter(|x| !words.filler.contains(x.text.as_str())).map(|x| stem(&x.text)).collect();
                if core.is_empty() {
                    core = stems.clone();
                }
                let capitals = t.len() == 1
                    && (2..=5).contains(&a.chars().count())
                    && a.chars().all(|c| c.is_uppercase() || c.is_ascii_digit())
                    && a.chars().any(char::is_uppercase);
                Some(Name { stems, core, glued: glue(a), initials: capitals.then(|| a.clone()) })
            })
            .collect();
        About { names }
    }

    pub fn is_empty(&self) -> bool {
        self.names.is_empty()
    }

    /// Long searches ("best budget mechanical keyboard") are rarely written out in full by anyone.
    fn sentence(&self) -> bool {
        self.names.iter().all(|n| n.stems.len() > 3)
    }

    fn find(&self, text: &str) -> (u8, Vec<Mark>) {
        let t = tokenize(text);
        let st: Vec<String> = t.iter().map(|x| stem(&x.text)).collect();
        let (mut best, mut marks) = (0, Vec::new());
        for n in &self.names {
            for i in 0..t.len() {
                let len = n.stems.len();
                let whole = i + len <= t.len()
                    && st[i..i + len] == n.stems[..]
                    && !t[i + 1..i + len].iter().any(|x| x.first)
                    && n.initials.as_ref().is_none_or(|c| &text[t[i].start..t[i].end] == c && !shouted(text, &t, i));
                let joined = n.glued.len() >= 6
                    && len > 1
                    && t[i].text.len() >= n.glued.len()
                    && glue(&t[i].text).contains(&n.glued);
                if whole || joined {
                    best = NAMED;
                    marks.push(Mark {
                        start: t[i].start,
                        end: t[if whole { i + len - 1 } else { i }].end,
                        class: "match",
                    });
                }
            }
            if best < NAMED && n.initials.is_none() && n.core.len() > 1 && n.core.iter().all(|c| st.contains(c)) {
                best = RELATED;
            }
        }
        (best, marks)
    }

    pub fn level(&self, d: &Doc) -> u8 {
        if self.names.is_empty() {
            return NAMED;
        }
        // The app was picked by its name, so its reviews are about it whatever they say.
        if d.src == "appstore" {
            return NAMED;
        }
        let place = glue(d.community.trim_start_matches("r/").split('@').next().unwrap_or(""));
        if self.names.iter().any(|n| n.glued.len() >= 5 && place.contains(&n.glued)) {
            return NAMED;
        }
        let title = self.find(&d.title).0;
        if title == NAMED {
            return NAMED;
        }
        // Words split between the title and the text still belong together.
        let all =
            if d.title.is_empty() { self.find(&d.body).0 } else { self.find(&format!("{}\n{}", d.title, d.body)).0 };
        title.max(all)
    }

    /// The words of the search itself, which are bound to come up and say nothing.
    pub fn stems(&self) -> impl Iterator<Item = String> + '_ {
        self.names.iter().flat_map(|n| n.core.iter().cloned().chain([n.glued.clone(), n.stems.join(" ")]))
    }

    /// Where the search's own words appear, for highlighting. Loose searches mark each word.
    pub fn marks(&self, text: &str, loose: bool) -> Vec<Mark> {
        let (_, mut out) = self.find(text);
        if out.is_empty() && loose {
            for x in tokenize(text) {
                let s = stem(&x.text);
                if self.names.iter().any(|n| n.initials.is_none() && n.core.contains(&s)) {
                    out.push(Mark { start: x.start, end: x.end, class: "match" });
                }
            }
        }
        out
    }
}

/// Which items a search covers, worked out once for each collection.
pub struct Reach {
    pub about: About,
    /// True when related items are included, not just those that use the name.
    pub loose: bool,
    pub on: Vec<bool>,
    /// The item itself mentions the search, rather than just sitting under something that does.
    pub says: Vec<bool>,
    /// Threads that would be added by including related items.
    pub more: usize,
    /// Accounts that started three or more of these threads, which usually means they're selling something.
    pub loud: HashSet<u32>,
}

impl Reach {
    /// `want` is "named", "related", or anything else to decide by what was found.
    /// `keep` picks out items someone added by hand, which belong whatever they say.
    pub fn new(
        s: &str,
        want: &str,
        docs: &[Doc],
        threads: &HashMap<String, Vec<u32>>,
        words: &Words,
        keep: impl Fn(usize) -> bool,
    ) -> Reach {
        let about = About::parse(s, words);
        if about.is_empty() {
            let (on, says) = (vec![true; docs.len()], vec![false; docs.len()]);
            return Reach { about, loose: true, on, says, more: 0, loud: HashSet::new() };
        }
        let level: Vec<u8> =
            docs.iter().enumerate().map(|(i, d)| if keep(i) { NAMED } else { about.level(d) }).collect();
        let touched = |least: u8| -> HashSet<&str> {
            docs.iter().zip(&level).filter(|(_, l)| **l >= least).map(|(d, _)| d.thread.as_str()).collect()
        };
        let (named, related) = (touched(NAMED).len(), touched(RELATED).len());
        let loose = match want {
            "named" => false,
            "related" => true,
            _ => named < if about.sentence() { 5 } else { 1 },
        };
        let least = if loose { RELATED } else { NAMED };
        let mut on = vec![false; docs.len()];
        for (root, members) in threads {
            // A post about the search brings its whole conversation. A passing mention brings only the replies to it.
            if members.iter().any(|i| docs[*i as usize].id == *root && level[*i as usize] >= least) {
                for i in members {
                    on[*i as usize] = true;
                }
                continue;
            }
            let mut kids: HashMap<&str, Vec<u32>> = HashMap::new();
            for i in members {
                kids.entry(docs[*i as usize].parent.as_str()).or_default().push(*i);
            }
            let mut next: Vec<u32> = members.iter().copied().filter(|i| level[*i as usize] >= least).collect();
            while let Some(i) = next.pop() {
                if !std::mem::replace(&mut on[i as usize], true) {
                    next.extend(kids.get(docs[i as usize].id.as_str()).into_iter().flatten());
                }
            }
        }
        let says: Vec<bool> = level.iter().map(|l| *l >= least).collect();
        let mut started: HashMap<u32, usize> = HashMap::new();
        for d in docs.iter().zip(&says).filter(|(d, s)| **s && d.voice != 0 && d.id == d.thread).map(|x| x.0) {
            *started.entry(d.voice).or_default() += 1;
        }
        let loud = started.into_iter().filter(|x| x.1 >= 3).map(|x| x.0).collect();
        Reach { about, loose, on, says, more: if loose { 0 } else { related - named }, loud }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn level(s: &str, title: &str, body: &str, community: &str) -> u8 {
        let d = Doc { title: title.into(), body: body.into(), community: community.into(), ..Doc::default() };
        About::parse(s, &Words::load()).level(&d)
    }

    #[test]
    fn names_are_matched_as_names() {
        let at = |t: &str| level("handshake ai", "", t, "");
        assert_eq!(at("Has anyone been paid by Handshake AI yet?"), NAMED);
        assert_eq!(at("handshake-ai onboarding took a week"), NAMED);
        assert_eq!(at("Got into #HandshakeAI today"), NAMED);
        assert_eq!(at("see joinhandshakeai"), NAMED);
        // The words are there, but not the name.
        assert_eq!(at("The TLS handshake was written by an AI"), RELATED);
        assert_eq!(at("We ended with a handshake. AI came up later."), RELATED);
        assert_eq!(at("The TCP handshake explained"), 0);
        assert_eq!(at("AI models keep getting better"), 0);
        assert_eq!(level("handshake ai", "Is it legit?", "My first week", "r/joinhandshakeai"), NAMED);
        assert_eq!(level("mechanical keyboards", "My first mechanical keyboard", "", ""), NAMED);
    }

    #[test]
    fn initials_are_not_ordinary_words() {
        assert_eq!(level("HAI", "", "HAI finally paid me", ""), NAMED);
        assert_eq!(level("HAI", "", "yeh kya hai bhai", ""), 0);
        assert_eq!(level("HAI", "", "ĐIỂM YẾU HÀNG THỦ HAI ĐỘI", ""), 0);
        assert_eq!(level("HAI", "", "HAI", ""), NAMED);
        assert_eq!(level("hai", "", "yeh kya hai bhai", ""), NAMED);
        assert_eq!(level("Handshake AI or HAI", "", "HAI finally paid me", ""), NAMED);
        assert_eq!(alternatives("Handshake AI, HAI or \"rock or roll\""), ["Handshake AI", "HAI", "rock or roll"]);
        assert_eq!(alternatives("  or , "), Vec::<String>::new());
    }

    #[test]
    fn a_mention_brings_its_replies_but_not_the_whole_thread() {
        let d = |id: &str, parent: &str, body: &str| Doc {
            id: id.into(),
            parent: parent.into(),
            thread: "p".into(),
            kind: if parent.is_empty() { "post" } else { "comment" }.into(),
            body: body.into(),
            ..Doc::default()
        };
        let docs = [
            d("p", "", "Who is hiring in December?"),
            d("a", "p", "We are, for a bakery"),
            d("b", "p", "Try Handshake AI"),
            d("c", "b", "They took weeks to answer me"),
            d("e", "c", "Same"),
        ];
        let threads = HashMap::from([("p".to_string(), vec![0, 1, 2, 3, 4])]);
        let r = Reach::new("handshake ai", "", &docs, &threads, &Words::load(), |_| false);
        assert_eq!(r.on, [false, false, true, true, true]);
        assert_eq!(r.says, [false, false, true, false, false]);
        assert!(!r.loose);
        let none = Reach::new("", "", &docs, &threads, &Words::load(), |_| false);
        assert!(none.on.iter().all(|x| *x));
        // Nothing uses the name, so fall back to what is related.
        assert!(Reach::new("hiring bakery", "", &docs, &threads, &Words::load(), |_| false).loose);
    }
}
