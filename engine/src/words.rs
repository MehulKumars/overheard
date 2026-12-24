//! The word lists and the small pattern matcher that reads them.

use crate::text::Token;
use std::collections::{HashMap, HashSet};

pub const CATEGORIES: [&str; 7] = ["complaint", "request", "question", "money", "switching", "workaround", "praise"];

#[derive(Debug)]
enum Slot {
    Any,
    Gap,
    OneOf(Vec<(String, bool)>),
}

struct Pattern {
    cat: u8,
    weight: u8,
    slots: Vec<Slot>,
}

pub struct Words {
    patterns: Vec<Pattern>,
    first: HashMap<String, Vec<u32>>,
    prefixes: Vec<(String, u32)>,
    anywhere: Vec<u32>,
    pub sentiment: HashMap<&'static str, i8>,
    /// Words that never start or end a theme.
    pub filler: HashSet<&'static str>,
    /// Words too general to be a theme alone, but fine beside a specific one ("mobile app").
    pub generic: HashSet<&'static str>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit {
    pub cat: u8,
    pub weight: u8,
    pub start: u32,
    pub end: u32,
}

fn slot(w: &str) -> Slot {
    match w {
        "_" => Slot::Any,
        ".." => Slot::Gap,
        _ => {
            let inner = w.strip_prefix('(').and_then(|x| x.strip_suffix(')')).unwrap_or(w);
            Slot::OneOf(
                inner
                    .split('|')
                    .map(|x| match x.strip_suffix('*') {
                        Some(p) => (p.to_string(), true),
                        None => (x.to_string(), false),
                    })
                    .collect(),
            )
        }
    }
}

/// Split a line on spaces, but keep "(a|b c)" groups together.
fn split(line: &str) -> Vec<String> {
    let (mut out, mut cur, mut depth) = (Vec::new(), String::new(), 0);
    for c in line.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if c == ' ' && depth == 0 {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(c);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Expand alternatives that contain several words, and optional "(x)?" groups, into plain patterns.
fn expand(parts: &[String]) -> Vec<Vec<String>> {
    let mut all: Vec<Vec<String>> = vec![vec![]];
    for p in parts {
        let (p, optional) = match p.strip_suffix('?') {
            Some(x) if x.ends_with(')') => (x, true),
            _ => (p.as_str(), false),
        };
        let mut variants: Vec<Vec<String>> = Vec::new();
        if let Some(inner) = p.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
            let (single, multi): (Vec<&str>, Vec<&str>) = inner.split('|').partition(|x| !x.contains(' '));
            if !single.is_empty() {
                variants.push(vec![format!("({})", single.join("|"))]);
            }
            for m in multi {
                variants.push(m.split(' ').map(String::from).collect());
            }
        } else {
            variants.push(vec![p.to_string()]);
        }
        if optional {
            variants.push(vec![]);
        }
        all = all
            .iter()
            .flat_map(|a| variants.iter().map(move |v| a.iter().cloned().chain(v.iter().cloned()).collect()))
            .collect();
    }
    all
}

impl Words {
    pub fn load() -> Words {
        let mut w = Words {
            patterns: vec![],
            first: HashMap::new(),
            prefixes: vec![],
            anywhere: vec![],
            sentiment: HashMap::new(),
            filler: HashSet::new(),
            generic: HashSet::new(),
        };
        let mut cat = 0u8;
        for line in include_str!("words/signals.txt").lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some(name) = line.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
                cat = CATEGORIES.iter().position(|c| *c == name).expect("unknown category in signals.txt") as u8;
                continue;
            }
            let (body, weight) = match line.rsplit_once(" =") {
                Some((b, n)) => (b, n.parse().expect("bad weight in signals.txt")),
                None => (line, 2),
            };
            for parts in expand(&split(body)) {
                let slots: Vec<Slot> = parts.iter().map(|p| slot(p)).collect();
                let i = w.patterns.len() as u32;
                match &slots[0] {
                    Slot::OneOf(alts) => {
                        for (a, prefix) in alts {
                            if *prefix {
                                w.prefixes.push((a.clone(), i));
                            } else {
                                w.first.entry(a.clone()).or_default().push(i);
                            }
                        }
                    }
                    _ => w.anywhere.push(i),
                }
                w.patterns.push(Pattern { cat, weight, slots });
            }
        }
        for line in include_str!("words/sentiment.txt").lines() {
            if let Some((k, v)) = line.split_once(' ') {
                w.sentiment.insert(k, v.trim().parse().expect("bad number in sentiment.txt"));
            }
        }
        w.filler.extend(include_str!("words/filler.txt").split_whitespace());
        w.generic.extend(include_str!("words/generic.txt").split_whitespace());
        w
    }

    /// Try to match `slots` with the next word at `at`. Returns the index after the last matched word.
    fn fits(&self, slots: &[Slot], t: &[Token], at: usize, began: bool) -> Option<usize> {
        let Some((head, rest)) = slots.split_first() else { return Some(at) };
        if let Slot::Gap = head {
            return (0..=3).find_map(|k| {
                let skipped = t.get(at..at + k)?;
                if skipped.iter().any(|x| x.first) {
                    return None;
                }
                self.fits(rest, t, at + k, true)
            });
        }
        let tok = t.get(at)?;
        // A phrase never runs across a sentence break.
        if began && tok.first {
            return None;
        }
        let ok = match head {
            Slot::OneOf(alts) => {
                alts.iter().any(|(x, prefix)| if *prefix { tok.text.starts_with(x.as_str()) } else { tok.text == *x })
            }
            _ => true,
        };
        if ok {
            self.fits(rest, t, at + 1, true)
        } else {
            None
        }
    }

    /// Find every signal in a run of tokens. Overlapping hits in one category keep the strongest.
    pub fn hits(&self, t: &[Token]) -> Vec<Hit> {
        const NOT: [&str; 14] = [
            "not", "no", "never", "don't", "doesn't", "didn't", "isn't", "wasn't", "aren't", "won't", "wouldn't",
            "without", "hardly", "nothing",
        ];
        let mut out: Vec<Hit> = Vec::new();
        for i in 0..t.len() {
            let word = t[i].text.as_str();
            let direct = self.first.get(word).into_iter().flatten().copied();
            let pre = self.prefixes.iter().filter(|(p, _)| word.starts_with(p.as_str())).map(|(_, i)| *i);
            for p in direct.chain(pre).chain(self.anywhere.iter().copied()) {
                let p = &self.patterns[p as usize];
                let Some(end) = self.fits(&p.slots, t, i, false) else { continue };
                // "not worth it" is still money talk, but "don't love it" is not praise.
                if matches!(CATEGORIES[p.cat as usize], "praise" | "complaint") {
                    let negated = (i.saturating_sub(3)..i)
                        .rev()
                        .take_while(|&j| !t[j + 1].first)
                        .any(|j| NOT.contains(&t[j].text.as_str()));
                    if negated {
                        continue;
                    }
                }
                let h = Hit { cat: p.cat, weight: p.weight, start: t[i].start as u32, end: t[end - 1].end as u32 };
                match out.iter_mut().rev().find(|o| o.cat == h.cat && o.start < h.end && h.start < o.end) {
                    Some(o) => {
                        o.start = o.start.min(h.start);
                        o.end = o.end.max(h.end);
                        o.weight = o.weight.max(h.weight);
                    }
                    None => out.push(h),
                }
            }
        }
        out.sort_by_key(|h| (h.start, h.cat));
        out
    }

    /// Rough mood of a run of words, from -1 to 1, and how many words carried any.
    pub fn mood(&self, t: &[Token]) -> (f32, u32) {
        let (mut sum, mut n) = (0f32, 0u32);
        for i in 0..t.len() {
            let Some(&v) = self.sentiment.get(t[i].text.as_str()) else { continue };
            let mut v = v as f32;
            let back = &t[i.saturating_sub(3)..i];
            if back.iter().any(|b| {
                matches!(
                    b.text.as_str(),
                    "not"
                        | "never"
                        | "no"
                        | "don't"
                        | "doesn't"
                        | "didn't"
                        | "isn't"
                        | "wasn't"
                        | "can't"
                        | "won't"
                        | "hardly"
                        | "without"
                )
            }) {
                v *= -0.6;
            }
            if back.last().is_some_and(|b| {
                matches!(
                    b.text.as_str(),
                    "very" | "really" | "so" | "extremely" | "absolutely" | "super" | "incredibly"
                )
            }) {
                v *= 1.3;
            }
            sum += v;
            n += 1;
        }
        if n == 0 {
            (0.0, 0)
        } else {
            ((sum / (sum * sum + 15.0).sqrt()).clamp(-1.0, 1.0), n)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::tokenize;

    fn found(s: &str) -> Vec<(&'static str, String)> {
        let w = Words::load();
        w.hits(&tokenize(s))
            .into_iter()
            .map(|h| (CATEGORIES[h.cat as usize], s[h.start as usize..h.end as usize].to_string()))
            .collect()
    }
    fn has(s: &str, cat: &str) -> bool {
        found(s).iter().any(|(c, _)| *c == cat)
    }

    #[test]
    fn each_category_is_recognised() {
        for (cat, s) in [
            ("complaint", "The sync keeps losing my notes and it drives me crazy."),
            ("complaint", "Such a hassle to set up."),
            ("request", "Is there a way to export everything?"),
            ("request", "I wish it had folders"),
            ("request", "Can anyone recommend something?"),
            ("question", "How do I turn this off"),
            ("money", "It's $8/month now, too expensive for me"),
            ("money", "They raised the price again"),
            ("money", "I'd gladly pay for that"),
            ("switching", "I switched from Evernote to Joplin"),
            ("switching", "ditched the whole thing for Obsidian"),
            ("switching", "Thinking about leaving"),
            ("workaround", "I ended up writing a script"),
            ("workaround", "my workaround is a cron job"),
            ("workaround", "I wrote a small script for it"),
            ("praise", "It's a game changer"),
            ("praise", "Never looked back"),
        ] {
            assert!(has(s, cat), "{cat}: {s} -> {:?}", found(s));
        }
    }

    #[test]
    fn negation_and_sentence_breaks_are_respected() {
        assert!(!has("I don't love it", "praise"));
        assert!(!has("It was never a nightmare", "complaint"));
        assert!(!has("I switched. From now on we rest", "switching"));
        assert!(has("Can’t recommend it enough", "praise"));
    }

    #[test]
    fn matches_cover_the_phrase() {
        assert_eq!(found("ugh, drives me crazy, honestly"), [("complaint", "drives me crazy".to_string())]);
    }

    #[test]
    fn mood_points_the_right_way() {
        let w = Words::load();
        let m = |s: &str| w.mood(&tokenize(s)).0;
        assert!(m("I love this, it is excellent") > 0.4);
        assert!(m("terrible and slow, I regret it") < -0.4);
        assert!(m("not great") < 0.0);
        assert_eq!(m("the table is brown"), 0.0);
    }
}
