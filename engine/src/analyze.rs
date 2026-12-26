//! What the collection says: signals, themes, trends, comparisons, links and communities.

use crate::about::Reach;
use crate::doc::Doc;
use crate::index::{hit_marks, own_words, query_marks, segments, snippet, Index, Mark, Query, Sort};
use crate::text::{civil, days_from_civil, fold, sentence_at, stem, tokenize, Token};
use crate::words::{Words, CATEGORIES};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub struct View<'a> {
    pub docs: &'a [Doc],
    pub ix: &'a Index,
    pub words: &'a Words,
    pub now: i64,
    /// What the search was about. Everything below is limited to the items it covers.
    pub reach: Option<&'a Reach>,
}

fn round(x: f32) -> f64 {
    (x as f64 * 100.0).round() / 100.0
}

/// Distinct people behind a set of items. Items without a known author count once each.
fn voices<'a>(docs: impl Iterator<Item = &'a Doc>) -> usize {
    let (mut set, mut unknown) = (HashSet::new(), 0);
    for d in docs {
        if d.voice == 0 {
            unknown += 1
        } else {
            set.insert(d.voice);
        }
    }
    set.len() + unknown
}

/// The words around one phrase, and which phrase they came from.
struct Quote {
    doc: u32,
    title: bool,
    start: usize,
    end: usize,
}

impl<'a> View<'a> {
    pub fn scope(&self, q: &str) -> (Query, Vec<u32>) {
        let q = Query::parse(q, self.now);
        let ids = self.find(&q, Sort::Relevance).into_iter().map(|x| x.0).collect();
        (q, ids)
    }

    fn find(&self, q: &Query, sort: Sort) -> Vec<(u32, f32)> {
        let mut v = self.ix.search(self.docs, q, sort);
        if let Some(r) = self.reach {
            v.retain(|(i, _)| r.on[*i as usize]);
        }
        v
    }

    /// Everything worth highlighting in a text: the search itself, then whatever is being filtered for.
    fn marks(&self, text: &str, q: &Query) -> Vec<Mark> {
        let mut m = self.reach.map(|r| r.about.marks(text, r.loose)).unwrap_or_default();
        m.extend(query_marks(text, q));
        m
    }

    fn counted(&self, q: &str) -> (Query, Vec<u32>) {
        let (q, mut ids) = self.scope(q);
        ids.retain(|i| self.docs[*i as usize].countable());
        (q, ids)
    }

    fn heading(&self, i: u32) -> String {
        let d = &self.docs[i as usize];
        if !d.heading().is_empty() {
            return d.heading().to_string();
        }
        self.ix
            .threads
            .get(&d.thread)
            .and_then(|v| v.iter().map(|j| &self.docs[*j as usize]).find(|x| !x.title.is_empty()))
            .map(|x| x.title.clone())
            .unwrap_or_default()
    }

    /// The facts every item in a list carries.
    pub fn card(&self, i: u32) -> Value {
        let d = &self.docs[i as usize];
        json!({"id": d.id, "src": d.src, "kind": d.kind, "community": d.community, "score": d.score, "stars": d.stars, "replies": d.replies, "created": d.created, "url": d.url, "thread": d.thread,
            "have": self.gathered(i), "heading": self.heading(i), "signals": self.ix.categories(i, 2), "copies": self.ix.copies.get(&i).copied().unwrap_or(0), "suspicious": self.ix.suspicious[i as usize]})
    }

    /// How many replies to this post were collected, at any depth.
    fn gathered(&self, i: u32) -> usize {
        let d = &self.docs[i as usize];
        if d.kind == "post" {
            self.ix.threads.get(&d.id).map_or(0, |t| t.len().saturating_sub(1))
        } else {
            0
        }
    }

    pub fn search(&self, q: &str, sort: Sort, offset: usize, limit: usize) -> Value {
        let query = Query::parse(q, self.now);
        let found = self.find(&query, sort);
        let items: Vec<Value> = found
            .iter()
            .skip(offset)
            .take(limit)
            .map(|(i, _)| {
                let d = &self.docs[*i as usize];
                let mut c = self.card(*i);
                let qm = query_marks(&d.body, &query);
                let marks = if qm.is_empty() { hit_marks(&self.ix.body_hits[*i as usize]) } else { qm };
                c["title"] = segments(&d.title, 0, d.title.len(), query_marks(&d.title, &query));
                c["text"] = snippet(&d.body, marks, 320);
                c
            })
            .collect();
        json!({"total": found.len(), "voices": voices(found.iter().map(|(i, _)| &self.docs[*i as usize])), "items": items, "notes": query.notes})
    }

    /// A whole thread in reading order, with everything marked up.
    pub fn thread(&self, id: &str, q: &str) -> Value {
        let query = Query::parse(q, self.now);
        // Most requests are for a thread's own id, which the index can find without a scan.
        let quick =
            self.ix.threads.get(id).and_then(|m| m.iter().find(|i| self.docs[**i as usize].id == id).or(m.first()));
        let Some(at) = quick.map(|i| *i as usize).or_else(|| self.docs.iter().position(|d| d.id == id)) else {
            return json!({"items": []});
        };
        let root = if self.docs[at].thread.is_empty() { &self.docs[at].id } else { &self.docs[at].thread };
        let members = self.ix.threads.get(root).cloned().unwrap_or_default();
        let ids: HashSet<&str> = members.iter().map(|i| self.docs[*i as usize].id.as_str()).collect();
        let mut kids: HashMap<&str, Vec<u32>> = HashMap::new();
        let mut tops = Vec::new();
        for &i in &members {
            let d = &self.docs[i as usize];
            if !d.parent.is_empty() && d.parent != d.id && ids.contains(d.parent.as_str()) {
                kids.entry(d.parent.as_str()).or_default().push(i);
            } else {
                tops.push(i);
            }
        }
        let transcript = self.docs[at].kind == "transcript";
        tops.sort_by_key(|i| {
            let d = &self.docs[*i as usize];
            (d.kind != "post", if transcript { *i as i64 } else { -d.score }, -d.created)
        });
        let mut stack: Vec<(u32, usize)> = tops.iter().rev().map(|i| (*i, 0)).collect();
        let mut seen = HashSet::new();
        let mut items = Vec::new();
        while let Some((i, depth)) = stack.pop() {
            if !seen.insert(i) || items.len() >= 5000 {
                continue;
            }
            let d = &self.docs[i as usize];
            let mut c = self.card(i);
            c["title"] = segments(&d.title, 0, d.title.len(), self.marks(&d.title, &query));
            c["text"] = segments(&d.body, 0, d.body.len(), self.marks(&d.body, &query));
            c["on"] = json!(self.reach.is_none_or(|r| r.on[i as usize]));
            c["says"] = json!(self.reach.is_some_and(|r| r.says[i as usize]));
            c["depth"] = json!(depth);
            c["links"] = json!(d.links);
            c["focus"] = json!(d.id == id);
            // The comment this answers was deleted, or never collected.
            c["orphan"] = json!(depth == 0 && !d.parent.is_empty() && d.parent != d.thread);
            items.push(c);
            if let Some(k) = kids.get_mut(d.id.as_str()) {
                // The best-liked reply comes first, then the earliest. Reviews read newest first.
                let reviews = d.src == "appstore";
                k.sort_by_key(|i| {
                    let x = &self.docs[*i as usize];
                    (if reviews { 0 } else { x.score }, if reviews { x.created } else { -x.created })
                });
                for x in k.iter() {
                    stack.push((*x, depth + 1));
                }
            }
        }
        json!({"heading": self.heading(at as u32), "items": items})
    }

    /// One row per conversation, the way people look for things: what it is, where, when, and the part that matters.
    /// An account that started several of them gets one row, unless `by` asks for that account alone.
    pub fn rows(&self, q: &str, src: &str, sort: &str, by: u32, offset: usize, limit: usize) -> Value {
        struct Row {
            best: u32,
            rank: (bool, u32, f32),
            root: Option<u32>,
            when: i64,
            found: usize,
            /// Other threads by the same account, folded into this one.
            same: usize,
        }
        let query = Query::parse(q, self.now);
        let says = |i: u32| self.reach.is_none_or(|r| r.about.is_empty() || r.says[i as usize]);
        let mut rows: HashMap<&str, Row> = HashMap::new();
        for (i, score) in self.find(&query, Sort::Relevance) {
            let d = &self.docs[i as usize];
            let root = d.id == d.thread;
            // With a filter on, every match counts. Without one, replies only count when they mention the search.
            if q.trim().is_empty() && !root && !says(i) && self.reach.is_some_and(|r| !r.about.is_empty()) {
                continue;
            }
            let strength = query.signals.iter().map(|c| self.ix.strength(i, *c)).max().unwrap_or(0);
            let rank = (if q.trim().is_empty() { root } else { says(i) }, strength, score);
            let r =
                rows.entry(d.thread.as_str()).or_insert(Row { best: i, rank, root: None, when: 0, found: 0, same: 0 });
            r.found += 1;
            if root {
                r.root = Some(i);
            }
            r.when = r.when.max(d.created);
            if rank.partial_cmp(&r.rank).is_some_and(|o| o.is_gt()) {
                (r.best, r.rank) = (i, rank);
            }
        }
        for (id, r) in rows.iter_mut() {
            if r.root.is_none() {
                r.root = self.ix.threads[*id].iter().copied().find(|i| self.docs[*i as usize].id == *id);
            } else if q.trim().is_empty() && self.docs[r.root.unwrap() as usize].created > 0 {
                // A post is as old as itself. A passing mention is as old as the mention.
                r.when = self.docs[r.root.unwrap() as usize].created;
            }
        }
        let starter = |r: &Row| r.root.map_or(0, |i| self.docs[i as usize].voice);
        if by != 0 {
            rows.retain(|_, r| starter(r) == by);
        } else if let Some(reach) = self.reach.filter(|r| !r.loud.is_empty()) {
            let mut newest: HashMap<u32, (i64, &str, usize)> = HashMap::new();
            for (id, r) in rows.iter().filter(|(_, r)| reach.loud.contains(&starter(r))) {
                let e = newest.entry(starter(r)).or_insert((r.when, id, 0));
                e.2 += 1;
                if (r.when, *id) > (e.0, e.1) {
                    (e.0, e.1) = (r.when, id);
                }
            }
            rows.retain(|id, r| newest.get(&starter(r)).is_none_or(|e| e.1 == *id));
            for (_, id, n) in newest.values() {
                rows.get_mut(id).unwrap().same = n - 1;
            }
        }
        let mut by: HashMap<&str, usize> = HashMap::new();
        for r in rows.values() {
            *by.entry(self.docs[r.best as usize].src.as_str()).or_default() += 1;
        }
        let mut by: Vec<_> = by.into_iter().collect();
        by.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        let mut list: Vec<(&str, Row)> =
            rows.into_iter().filter(|(_, r)| src.is_empty() || self.docs[r.best as usize].src == src).collect();
        let size = |r: &Row| r.root.map_or(0, |i| (self.docs[i as usize].replies as usize).max(self.gathered(i)));
        let score = |r: &Row| self.docs[r.root.unwrap_or(r.best) as usize].score;
        list.sort_by(|(x, a), (y, b)| {
            match sort {
                "best" => b.rank.partial_cmp(&a.rank).unwrap_or(std::cmp::Ordering::Equal),
                "discussed" => size(b).cmp(&size(a)),
                "score" => score(b).cmp(&score(a)),
                "oldest" => (a.when == 0).cmp(&(b.when == 0)).then(a.when.cmp(&b.when)),
                _ => b.when.cmp(&a.when),
            }
            .then(b.when.cmp(&a.when))
            .then(x.cmp(y))
        });
        let items: Vec<Value> = list
            .iter()
            .skip(offset)
            .take(limit)
            .map(|(id, r)| {
                let d = &self.docs[r.best as usize];
                let head = r.root.map(|i| &self.docs[i as usize]).filter(|x| !x.title.is_empty());
                let title = head.map_or(self.heading(r.best), |x| x.title.clone());
                let mut marks = self.marks(&d.body, &query);
                marks.extend(hit_marks(&self.ix.body_hits[r.best as usize]).into_iter().filter(|m| {
                    query.signals.iter().any(|c| CATEGORIES[*c as usize] == m.class)
                }));
                json!({"id": id, "at": d.id, "url": head.map_or(&d.url, |x| &x.url), "src": d.src, "kind": d.kind, "community": d.community, "when": r.when, "score": score(r), "stars": d.stars,
                    "title": segments(&title, 0, title.len(), self.marks(&title, &query)), "text": snippet(&d.body, marks, 260),
                    "replies": size(r), "have": r.root.map_or(0, |i| self.gathered(i)), "found": r.found, "same": r.same, "by": if r.same > 0 { starter(r) } else { 0 }, "copies": self.ix.copies.get(&r.best).copied().unwrap_or(0), "suspicious": self.ix.suspicious[r.best as usize]})
            })
            .collect();
        json!({"total": list.len(), "sources": by, "items": items, "loose": self.reach.is_none_or(|r| r.loose), "more": self.reach.map_or(0, |r| r.more), "notes": query.notes})
    }

    /// The items of one thread in reading order, with how deeply each is nested.
    pub fn nested(&self, root: &str) -> Vec<(u32, usize)> {
        let t = self.thread(root, "");
        let at: HashMap<&str, u32> =
            self.ix.threads.get(root).into_iter().flatten().map(|i| (self.docs[*i as usize].id.as_str(), *i)).collect();
        t["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| Some((*at.get(c["id"].as_str()?)?, c["depth"].as_u64()? as usize)))
            .collect()
    }

    fn quote(&self, x: &Quote, extra: Vec<Mark>) -> Value {
        let d = &self.docs[x.doc as usize];
        let s = if x.title { &d.title } else { &d.body };
        let mut marks =
            hit_marks(if x.title { &self.ix.title_hits[x.doc as usize] } else { &self.ix.body_hits[x.doc as usize] });
        marks.extend(extra);
        let mut c = self.card(x.doc);
        c["text"] = segments(s, x.start, x.end, marks);
        c["plain"] = json!(&s[x.start..x.end]);
        c
    }

    fn best_hit(&self, i: u32, cat: u8, max: usize) -> Option<(u32, Quote)> {
        let d = &self.docs[i as usize];
        let t = self.ix.title_hits[i as usize].iter().map(|h| (true, h));
        let b = self.ix.body_hits[i as usize].iter().map(|h| (false, h));
        let (title, h) = t.chain(b).filter(|(_, h)| h.cat == cat).max_by_key(|(title, h)| (h.weight, *title))?;
        let s = if title { &d.title } else { &d.body };
        let (start, end) = if title { (0, s.len()) } else { sentence_at(s, h.start as usize, max) };
        let end = end.max((h.end as usize).min(start + max * 2)).min(s.len());
        let end = (end..=s.len()).find(|e| s.is_char_boundary(*e)).unwrap_or(s.len());
        Some((h.weight as u32, Quote { doc: i, title, start, end }))
    }

    /// Rank by how plain the statement is, then by how many people agreed with it.
    fn ranked(&self, ids: &[u32], cat: u8, max: usize) -> Vec<Quote> {
        let mut v: Vec<(f32, Quote)> = ids
            .iter()
            .filter(|i| self.ix.strength(**i, cat) >= 2)
            .filter_map(|i| {
                let (w, q) = self.best_hit(*i, cat, max)?;
                let len = (q.end - q.start) as f32;
                let shape = if len < 25.0 {
                    0.5
                } else if len > 40.0 {
                    1.0
                } else {
                    0.8
                };
                let agree = (2.0 + self.docs[*i as usize].score.max(0) as f32).ln();
                // Mixed remarks belong under what they complain about first.
                let mixed =
                    if CATEGORIES[cat as usize] == "praise" && self.ix.strength(*i, 0) >= w { 0.4 } else { 1.0 };
                // Someone posting about this over and over is rarely the voice to quote.
                let loud =
                    if self.reach.is_some_and(|r| r.loud.contains(&self.docs[*i as usize].voice)) { 0.3 } else { 1.0 };
                Some((w as f32 * agree * shape * mixed * loud, q))
            })
            .collect();
        v.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.doc.cmp(&b.1.doc)));
        v.into_iter().map(|x| x.1).collect()
    }

    /// At most a few quotes per person and per thread, so one loud voice can't fill the list.
    fn varied(&self, v: Vec<Quote>, per: usize) -> Vec<Quote> {
        let (mut by_voice, mut by_thread): (HashMap<u32, usize>, HashMap<&str, usize>) = Default::default();
        let (mut keep, mut rest) = (Vec::new(), Vec::new());
        for q in v {
            let d = &self.docs[q.doc as usize];
            let a = if d.voice == 0 { 0 } else { *by_voice.get(&d.voice).unwrap_or(&0) };
            let b = by_thread.get(d.thread.as_str()).copied().unwrap_or(0);
            if a >= per || b >= per * 3 {
                rest.push(q);
            } else {
                *by_voice.entry(d.voice).or_default() += 1;
                *by_thread.entry(&d.thread).or_default() += 1;
                keep.push(q);
            }
        }
        keep.extend(rest);
        keep
    }

    pub fn signals(&self, q: &str, cat: Option<u8>, offset: usize, limit: usize) -> Value {
        let (query, ids) = self.counted(q);
        let summary: Vec<Value> = (0..CATEGORIES.len() as u8).map(|c| {
            let have: Vec<u32> = ids.iter().copied().filter(|i| self.ix.strength(*i, c) >= 2).collect();
            json!({"cat": CATEGORIES[c as usize], "items": have.len(), "voices": voices(have.iter().map(|i| &self.docs[*i as usize])), "agreed": have.iter().map(|i| self.docs[*i as usize].score.max(0)).sum::<i64>()})
        }).collect();
        let quotes = cat.map(|c| {
            let all = self.varied(self.ranked(&ids, c, 300), 2);
            let n = all.len();
            json!({"total": n, "items": all.iter().skip(offset).take(limit).map(|x| self.quote(x, vec![])).collect::<Vec<_>>()})
        });
        json!({"scope": ids.len(), "voices": voices(ids.iter().map(|i| &self.docs[*i as usize])), "summary": summary, "quotes": quotes, "notes": query.notes})
    }

    pub fn top_quotes(&self, q: &str, cat: u8, n: usize) -> Vec<(u32, String)> {
        let (_, ids) = self.counted(q);
        self.varied(self.ranked(&ids, cat, 420), 1)
            .into_iter()
            .filter(|x| !self.ix.suspicious[x.doc as usize])
            .take(n)
            .map(|x| {
                let d = &self.docs[x.doc as usize];
                (x.doc, if x.title { &d.title } else { &d.body }[x.start..x.end].to_string())
            })
            .collect()
    }

    // ------------------------------------------------------------ themes

    /// Phrases many different people use. `mute` holds phrases the person has hidden.
    pub fn theme_list(&self, ids: &[u32], skip: &Query, mute: &[String], want: usize) -> Vec<Theme> {
        let muted: HashSet<String> = mute.iter().map(|m| key_of(m)).collect();
        let (mut qw, _, qp) = skip.marks();
        qw.extend(self.reach.iter().flat_map(|r| r.about.stems()));
        let toks: Vec<Vec<Token>> = ids
            .iter()
            .map(|i| {
                let d = &self.docs[*i as usize];
                let mut t = own_words(&d.body);
                let shift = t.len();
                t.extend(tokenize(&d.title));
                if let Some(x) = t.get_mut(shift) {
                    x.first = true;
                }
                t
            })
            .collect();
        // Give every word a number for its stem and work out once whether it can start, end or stand alone as a theme.
        #[derive(Clone, Copy)]
        struct Word {
            stem: u32,
            edge: bool,
            alone: bool,
        }
        let mut known: HashMap<&str, Word> = HashMap::new();
        let mut stems: HashMap<String, u32> = HashMap::new();
        let words: Vec<Vec<Word>> = toks
            .iter()
            .map(|t| {
                t.iter()
                    .map(|x| {
                        *known.entry(x.text.as_str()).or_insert_with(|| {
                            let next = stems.len() as u32;
                            Word {
                                stem: *stems.entry(stem(&x.text)).or_insert(next),
                                edge: self.edge(x, false),
                                alone: self.edge(x, true),
                            }
                        })
                    })
                    .collect()
            })
            .collect();
        let grams = |t: &[Token], w: &[Word], f: &mut dyn FnMut(usize, usize)| {
            for i in 0..t.len() {
                if !w[i].edge {
                    continue;
                }
                for n in 1..=3usize {
                    if i + n > t.len() || (n > 1 && t[i + n - 1].first) {
                        break;
                    }
                    if n == 1 {
                        if w[i].alone {
                            f(i, 1);
                        }
                    } else if w[i + n - 1].edge && w[i..i + n].iter().any(|x| x.alone) {
                        f(i, n);
                    }
                }
            }
        };
        let hash = |w: &[Word]| w.iter().fold(w.len() as u128, |h, x| h << 32 | x.stem as u128);
        let mut df: HashMap<u128, u32> = HashMap::new();
        let mut seen: Vec<u128> = Vec::new();
        for (t, w) in toks.iter().zip(&words) {
            seen.clear();
            grams(t, w, &mut |i, n| seen.push(hash(&w[i..i + n])));
            seen.sort_unstable();
            seen.dedup();
            for h in &seen {
                *df.entry(*h).or_default() += 1;
            }
        }
        let floor = if ids.len() < 60 {
            2
        } else if ids.len() < 1500 {
            3
        } else {
            4 + (ids.len() / 5000) as u32
        };

        struct Raw {
            n: usize,
            docs: Vec<u32>,
            voices: HashSet<u32>,
            names: HashMap<String, u32>,
        }
        let mut raw: HashMap<u128, Raw> = HashMap::new();
        for ((t, w), id) in toks.iter().zip(&words).zip(ids) {
            let d = &self.docs[*id as usize];
            grams(t, w, &mut |i, n| {
                let h = hash(&w[i..i + n]);
                if df[&h] < floor {
                    return;
                }
                let r = raw.entry(h).or_insert_with(|| Raw {
                    n,
                    docs: vec![],
                    voices: HashSet::new(),
                    names: HashMap::new(),
                });
                if r.docs.last() != Some(id) {
                    r.docs.push(*id);
                    r.voices.insert(if d.voice == 0 { *id | 1 << 31 } else { d.voice });
                }
                // A few hundred sightings are plenty to settle on a spelling.
                if r.docs.len() > 400 {
                    return;
                }
                let src = if t[i].start < d.body.len()
                    && d.body.get(t[i].start..t[i + n - 1].end).is_some_and(|x| fold(x).starts_with(&t[i].text))
                {
                    d.body.get(t[i].start..t[i + n - 1].end)
                } else {
                    d.title.get(t[i].start..t[i + n - 1].end)
                };
                if let Some(x) = src {
                    *r.names.entry(x.replace('\n', " ")).or_default() += 1;
                }
            });
        }
        let total = ids.len() as f32;
        let mut all: Vec<Theme> = raw
            .into_values()
            .filter(|r| r.voices.len() >= 2)
            .filter_map(|r| {
                // Prefer the lowercase spelling unless capitals are the norm (product names).
                let mut fams: HashMap<String, (u32, String, u32)> = HashMap::new();
                for (name, c) in &r.names {
                    let e = fams.entry(fold(name)).or_insert((0, String::new(), 0));
                    e.0 += c;
                    if *c > e.2 || (*c == e.2 && *name < e.1) {
                        e.1 = name.clone();
                        e.2 = *c;
                    }
                }
                let (label, _) =
                    fams.into_values().max_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1))).map(|x| (x.1, x.0))?;
                let key = key_of(&label);
                if muted.contains(&key) || qw.contains(&key) || qp.iter().any(|p| p.join(" ") == key) {
                    return None;
                }
                let share = r.docs.len() as f32 / total;
                let rarity = (1.0 / share.max(0.0005)).ln().max(0.35).min(3.5);
                let weight = r.voices.len() as f32 * rarity * [1.0, 1.0, 2.1, 2.4][r.n];
                Some(Theme { label, key, docs: r.docs, voices: r.voices.len(), weight })
            })
            .collect();
        all.sort_by(|a, b| b.weight.total_cmp(&a.weight).then(a.label.cmp(&b.label)));
        // When nearly everyone who used a phrase used a longer one, show the longer one ("plain text files", not "text files").
        let within = |a: &[&str], b: &[&str]| a.len() < b.len() && b.windows(a.len()).any(|w| w == a);
        let longer: Vec<Option<usize>> = all
            .iter()
            .map(|t| {
                let ws: Vec<&str> = t.key.split(' ').collect();
                all.iter().position(|o| {
                    o.docs.len() * 10 >= t.docs.len() * 7 && within(&ws, &o.key.split(' ').collect::<Vec<_>>())
                })
            })
            .collect();
        let mut slots: Vec<Option<Theme>> = all.into_iter().map(Some).collect();
        let mut out: Vec<Theme> = Vec::new();
        for i in 0..slots.len() {
            let mut k = i;
            while let Some(n) = longer[k] {
                k = n;
            }
            let Some(t) = slots[k].take() else { continue };
            let ws: Vec<&str> = t.key.split(' ').collect();
            let set: HashSet<u32> = t.docs.iter().copied().collect();
            let covered = out.iter().any(|o| {
                let os: Vec<&str> = o.key.split(' ').collect();
                if !ws.iter().any(|w| os.contains(w)) {
                    return false;
                }
                // A narrower phrase earns its own row when it covers only part of the broad one.
                if within(&os, &ws) && t.docs.len() * 10 < o.docs.len() * 6 {
                    return false;
                }
                o.docs.iter().filter(|d| set.contains(d)).count() as f32 / t.docs.len() as f32 > 0.6
            });
            if !covered {
                out.push(t);
            }
            if out.len() >= want {
                break;
            }
        }
        out
    }

    fn edge(&self, t: &Token, alone: bool) -> bool {
        let w = t.text.as_str();
        let n = w.chars().count();
        !self.words.filler.contains(w)
            && !(alone && self.words.generic.contains(w))
            && n >= if alone { 3 } else { 2 }
            && !w.chars().all(|c| c.is_ascii_digit() || c == '.')
            && w != "$#"
            && !(alone && self.words.sentiment.contains_key(w))
    }

    pub fn themes(&self, q: &str, mute: &[String], limit: usize) -> Value {
        let (query, ids) = self.counted(q);
        let list: Vec<Value> = self.theme_list(&ids, &query, mute, limit).into_iter().map(|t| {
            let mut mix = [0u32; 7];
            for i in &t.docs { for c in 0..7u8 { if self.ix.strength(*i, c) >= 2 { mix[c as usize] += 1; } } }
            let mood = t.docs.iter().map(|i| self.ix.mood[*i as usize]).sum::<f32>() / t.docs.len() as f32;
            json!({"label": t.label, "items": t.docs.len(), "voices": t.voices, "agreed": t.docs.iter().map(|i| self.docs[*i as usize].score.max(0)).sum::<i64>(), "mood": round(mood),
                "signals": CATEGORIES.iter().zip(mix).map(|(c, n)| json!([c, n])).collect::<Vec<_>>(), "quotes": self.phrase_quotes(&t.docs, &t.key, 3).iter().map(|(q, m)| self.quote(q, m.clone())).collect::<Vec<_>>()})
        }).collect();
        json!({"scope": ids.len(), "themes": list, "notes": query.notes})
    }

    fn phrase_quotes(&self, docs: &[u32], key: &str, n: usize) -> Vec<(Quote, Vec<Mark>)> {
        let ws: Vec<String> = key.split(' ').map(String::from).collect();
        let mut v: Vec<(f32, Quote, Vec<Mark>)> = docs
            .iter()
            .filter_map(|i| {
                let d = &self.docs[*i as usize];
                for (title, s) in [(false, &d.body), (true, &d.title)] {
                    let t = tokenize(s);
                    let st: Vec<String> = t.iter().map(|x| stem(&x.text)).collect();
                    let Some(p) = (0..st.len()).find(|p| st[*p..].starts_with(&ws)) else { continue };
                    let (start, end) = if title { (0, s.len()) } else { sentence_at(s, t[p].start, 260) };
                    let said = self.ix.hits(*i).filter(|h| h.weight >= 3).count().min(3) as f32;
                    let w = (2.0 + d.score.max(0) as f32).ln()
                        * (1.0 + said * 0.4)
                        * if end - start < 40 || title { 0.5 } else { 1.0 };
                    return Some((
                        w,
                        Quote { doc: *i, title, start, end },
                        vec![Mark { start: t[p].start, end: t[p + ws.len() - 1].end, class: "match" }],
                    ));
                }
                None
            })
            .collect();
        v.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.doc.cmp(&b.1.doc)));
        let mut seen = HashSet::new();
        v.into_iter()
            .filter(|(_, q, _)| {
                let d = &self.docs[q.doc as usize];
                d.voice == 0 || seen.insert(d.voice)
            })
            .take(n)
            .map(|(_, q, m)| (q, m))
            .collect()
    }

    // ------------------------------------------------------------ trends

    pub fn trends(&self, q: &str, against: &[String], mute: &[String]) -> Value {
        let (query, ids) = self.counted(q);
        let dated: Vec<u32> = ids.iter().copied().filter(|i| self.docs[*i as usize].created > 0).collect();
        if dated.is_empty() {
            return json!({"scope": ids.len(), "undated": ids.len(), "series": [], "labels": [], "rising": [], "fading": []});
        }
        let (lo, hi) =
            dated.iter().map(|i| self.docs[*i as usize].created).fold((i64::MAX, 0), |(a, b), t| (a.min(t), b.max(t)));
        let unit = match (hi - lo) / 86400 {
            0..=45 => Unit::Day,
            46..=240 => Unit::Week,
            241..=1500 => Unit::Month,
            1501..=4200 => Unit::Quarter,
            _ => Unit::Year,
        };
        let mut starts = vec![unit.floor(lo)];
        while let Some(n) = Some(unit.next(*starts.last().unwrap())).filter(|n| *n <= hi) {
            starts.push(n);
            if starts.len() > 400 {
                break;
            }
        }
        let count = |ids: &[u32]| {
            let mut v = vec![0u32; starts.len()];
            for i in ids {
                let t = self.docs[*i as usize].created;
                if t > 0 {
                    let k = starts.partition_point(|s| *s <= t);
                    if k > 0 {
                        v[k - 1] += 1;
                    }
                }
            }
            v
        };
        let mut series =
            vec![json!({"name": if q.trim().is_empty() { "Everything" } else { q.trim() }, "values": count(&dated)})];
        for a in against.iter().filter(|a| !a.trim().is_empty()) {
            let (_, x) = self.counted(&format!("{q} {a}"));
            series.push(json!({"name": a.trim(), "values": count(&x)}));
        }

        // Compare the last quarter of the period with everything before it.
        let split = hi - (hi - lo) / 4;
        let (new, old): (Vec<u32>, Vec<u32>) = dated.iter().partition(|i| self.docs[**i as usize].created >= split);
        let (mut rising, mut fading) = (vec![], vec![]);
        if new.len() >= 8 && old.len() >= 8 {
            let isnew: HashSet<u32> = new.iter().copied().collect();
            let mut v: Vec<(f32, Theme, usize)> = self
                .theme_list(&dated, &query, mute, 160)
                .into_iter()
                .map(|t| {
                    let a = t.docs.iter().filter(|d| isnew.contains(d)).count();
                    let b = t.docs.len() - a;
                    let odds = |x: usize, n: usize| ((x as f32 + 0.5) / (n as f32 + 1.0)).ln();
                    let lift = (odds(a, new.len()) - odds(b, old.len()))
                        / (1.0 / (a as f32 + 0.5) + 1.0 / (b as f32 + 0.5)).sqrt();
                    (lift, t, a)
                })
                .collect();
            v.sort_by(|a, b| b.0.total_cmp(&a.0));
            let row = |(_, t, a): &(f32, Theme, usize)| json!({"label": t.label, "recent": round(*a as f32 * 100.0 / new.len() as f32), "before": round((t.docs.len() - a) as f32 * 100.0 / old.len() as f32), "items": t.docs.len()});
            rising = v.iter().filter(|x| x.0 > 1.2).take(10).map(row).collect();
            fading = v.iter().rev().filter(|x| x.0 < -1.2).take(10).map(row).collect();
        }
        json!({"scope": ids.len(), "undated": ids.len() - dated.len(), "unit": unit.name(), "labels": starts.iter().map(|t| unit.label(*t)).collect::<Vec<_>>(), "starts": starts, "series": series, "split": split, "rising": rising, "fading": fading, "notes": query.notes})
    }

    // ------------------------------------------------------------ comparisons

    /// Compare named things. Each name may list spellings: "Obsidian | obsidian.md".
    pub fn compare(&self, q: &str, names: &[String]) -> Value {
        let (query, ids) = self.counted(q);
        let terms: Vec<(String, Vec<Vec<String>>)> = names
            .iter()
            .filter_map(|n| {
                let alts: Vec<Vec<String>> = n
                    .split('|')
                    .map(|a| tokenize(a).into_iter().map(|t| t.text).collect::<Vec<_>>())
                    .filter(|a| !a.is_empty())
                    .collect();
                let label = n.split('|').next().unwrap_or("").trim().to_string();
                (!alts.is_empty() && !label.is_empty()).then_some((label, alts))
            })
            .collect();
        struct Side {
            docs: Vec<u32>,
            pos: u32,
            neg: u32,
            flat: u32,
            mix: [u32; 7],
            good: Vec<(f32, u32, bool, usize, usize)>,
            bad: Vec<(f32, u32, bool, usize, usize)>,
        }
        let mut sides: Vec<Side> = terms
            .iter()
            .map(|_| Side { docs: vec![], pos: 0, neg: 0, flat: 0, mix: [0; 7], good: vec![], bad: vec![] })
            .collect();
        let mut both: Vec<(i64, Quote, Vec<Mark>)> = Vec::new();
        let mut moves: HashMap<(usize, usize), (HashSet<u32>, Option<(i64, Quote)>)> = HashMap::new();
        for &i in &ids {
            let d = &self.docs[i as usize];
            for (title, s) in [(true, &d.title), (false, &d.body)] {
                let t = if title { tokenize(s) } else { own_words(s) };
                let mut a = 0;
                while a < t.len() {
                    let b = (a + 1..t.len()).find(|k| t[*k].first).unwrap_or(t.len());
                    let sent = &t[a..b];
                    // Where each name appears in this sentence.
                    let mut at: Vec<(usize, usize, usize)> = Vec::new();
                    for (k, (_, alts)) in terms.iter().enumerate() {
                        for alt in alts {
                            for p in 0..sent.len() {
                                if sent.len() >= p + alt.len()
                                    && alt.iter().enumerate().all(|(j, w)| {
                                        let x = &sent[p + j].text;
                                        x == w || (j + 1 == alt.len() && x.strip_suffix("'s") == Some(w))
                                    })
                                    && !at.iter().any(|(q, n, o)| *o == k && p < q + n && *q < p + alt.len())
                                {
                                    at.push((p, alt.len(), k));
                                }
                            }
                        }
                    }
                    if !at.is_empty() {
                        at.sort();
                        let (from, to) = (sent[0].start, sent[sent.len() - 1].end);
                        let (qa, qb) = if title {
                            (0, s.len())
                        } else {
                            let (x, y) = sentence_at(s, from, 280);
                            (x, y.max(at[0].0.min(y)))
                        };
                        let _ = to;
                        let distinct: HashSet<usize> = at.iter().map(|x| x.2).collect();
                        for &k in &distinct {
                            // With several names in one sentence, judge each by the words nearest to it.
                            let near: Vec<Token> = if distinct.len() == 1 {
                                sent.to_vec()
                            } else {
                                sent.iter()
                                    .enumerate()
                                    .filter(|(j, _)| {
                                        at.iter()
                                            .min_by_key(
                                                |(p, n, _)| if *j < *p { p - j } else { j.saturating_sub(p + n - 1) },
                                            )
                                            .is_some_and(|x| x.2 == k)
                                    })
                                    .map(|(_, t)| t.clone())
                                    .collect()
                            };
                            let (m, n) = self.words.mood(&near);
                            let side = &mut sides[k];
                            if side.docs.last() != Some(&i) {
                                side.docs.push(i);
                            }
                            let w = m.abs() * (2.0 + d.score.max(0) as f32).ln();
                            if n > 0 && m > 0.15 {
                                side.pos += 1;
                                side.good.push((w, i, title, qa, qb));
                            } else if n > 0 && m < -0.15 {
                                side.neg += 1;
                                side.bad.push((w, i, title, qa, qb));
                            } else {
                                side.flat += 1;
                            }
                        }
                        if distinct.len() >= 2 {
                            let marks = at
                                .iter()
                                .map(|(p, n, _)| Mark {
                                    start: sent[*p].start,
                                    end: sent[*p + n - 1].end,
                                    class: "match",
                                })
                                .collect();
                            both.push((d.score, Quote { doc: i, title, start: qa, end: qb }, marks));
                        }
                        if let Some((x, y)) = moved(sent, &at) {
                            let e = moves.entry((x, y)).or_insert((HashSet::new(), None));
                            e.0.insert(if d.voice == 0 { i | 1 << 31 } else { d.voice });
                            if e.1.as_ref().is_none_or(|(s, _)| d.score > *s) {
                                e.1 = Some((d.score, Quote { doc: i, title, start: qa, end: qb }));
                            }
                        }
                    }
                    a = b;
                }
            }
        }
        for s in sides.iter_mut() {
            for i in &s.docs {
                for c in 0..7u8 {
                    if self.ix.strength(*i, c) >= 2 {
                        s.mix[c as usize] += 1;
                    }
                }
            }
        }
        let pick = |v: &mut Vec<(f32, u32, bool, usize, usize)>| -> Vec<Value> {
            v.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
            let mut seen = HashSet::new();
            v.iter()
                .filter(|x| seen.insert(x.1))
                .take(4)
                .map(|x| self.quote(&Quote { doc: x.1, title: x.2, start: x.3, end: x.4 }, vec![]))
                .collect()
        };
        let rows: Vec<Value> = terms.iter().zip(sides.iter_mut()).map(|((name, _), s)| json!({"name": name, "items": s.docs.len(), "voices": voices(s.docs.iter().map(|i| &self.docs[*i as usize])), "positive": s.pos, "negative": s.neg, "neutral": s.flat,
            "signals": CATEGORIES.iter().zip(s.mix).map(|(c, n)| json!([c, n])).collect::<Vec<_>>(), "good": pick(&mut s.good), "bad": pick(&mut s.bad)})).collect();
        both.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.doc.cmp(&b.1.doc)));
        let mut flows: Vec<(usize, Value)> = moves.into_iter().map(|((x, y), (v, q))| (v.len(), json!({"from": terms.get(x).map(|t| t.0.as_str()), "to": terms.get(y).map(|t| t.0.as_str()), "voices": v.len(), "quote": q.map(|(_, q)| self.quote(&q, vec![]))}))).collect();
        flows.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.to_string().cmp(&b.1.to_string())));
        json!({"scope": ids.len(), "rows": rows, "together": both.len(), "both": both.into_iter().take(6).map(|(_, q, m)| self.quote(&q, m)).collect::<Vec<_>>(), "moves": flows.into_iter().map(|x| x.1).collect::<Vec<_>>(), "notes": query.notes})
    }

    // ------------------------------------------------------------ links, communities, totals

    pub fn links(&self, q: &str, limit: usize) -> Value {
        let (query, ids) = self.counted(q);
        struct Site {
            voices: HashSet<u32>,
            items: u32,
            agreed: i64,
            pages: HashMap<String, u32>,
        }
        let mut m: HashMap<String, Site> = HashMap::new();
        for i in &ids {
            let d = &self.docs[*i as usize];
            let mut seen = HashSet::new();
            for u in &d.links {
                let rest = u.split("//").nth(1).unwrap_or("");
                let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_lowercase();
                let host = host.trim_start_matches("www.").to_string();
                if host.is_empty()
                    || [
                        "reddit.com",
                        "redd.it",
                        "redditmedia.com",
                        "redditstatic.com",
                        "imgur.com",
                        "giphy.com",
                        "tenor.com",
                        "news.ycombinator.com",
                    ]
                    .iter()
                    .any(|h| host == *h || host.ends_with(&format!(".{h}")))
                {
                    continue;
                }
                // On shared hosts the owner's name matters more than the domain.
                let name = if matches!(
                    host.as_str(),
                    "github.com" | "gitlab.com" | "apps.apple.com" | "chromewebstore.google.com"
                ) {
                    let p: Vec<&str> = rest.split(['/', '?', '#']).skip(1).take(2).filter(|x| !x.is_empty()).collect();
                    if p.is_empty() {
                        host.clone()
                    } else {
                        format!("{host}/{}", p.join("/"))
                    }
                } else {
                    host.clone()
                };
                if !seen.insert(name.clone()) {
                    continue;
                }
                let e = m.entry(name).or_insert(Site {
                    voices: HashSet::new(),
                    items: 0,
                    agreed: 0,
                    pages: HashMap::new(),
                });
                e.voices.insert(if d.voice == 0 { *i | 1 << 31 } else { d.voice });
                e.items += 1;
                e.agreed += d.score.max(0);
                *e.pages.entry(u.clone()).or_default() += 1;
            }
        }
        let mut v: Vec<(String, Site)> = m.into_iter().collect();
        v.sort_by(|a, b| b.1.voices.len().cmp(&a.1.voices.len()).then(b.1.agreed.cmp(&a.1.agreed)).then(a.0.cmp(&b.0)));
        let total = v.len();
        json!({"scope": ids.len(), "total": total, "sites": v.into_iter().take(limit).map(|(n, s)| { let top = s.pages.iter().max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(a.0))).map(|x| x.0.clone()); json!({"name": n, "voices": s.voices.len(), "items": s.items, "agreed": s.agreed, "top": top}) }).collect::<Vec<_>>(), "notes": query.notes})
    }

    pub fn communities(&self, q: &str, limit: usize) -> Value {
        let (query, ids) = self.scope(q);
        struct C {
            src: String,
            items: u32,
            voices: HashSet<u32>,
            scores: Vec<i64>,
            mix: [u32; 7],
            last: i64,
        }
        let mut m: HashMap<&str, C> = HashMap::new();
        for i in &ids {
            let d = &self.docs[*i as usize];
            let e = m.entry(&d.community).or_insert(C {
                src: d.src.clone(),
                items: 0,
                voices: HashSet::new(),
                scores: vec![],
                mix: [0; 7],
                last: 0,
            });
            e.items += 1;
            if d.voice != 0 {
                e.voices.insert(d.voice);
            }
            e.scores.push(d.score);
            e.last = e.last.max(d.created);
            if d.countable() {
                for c in 0..7u8 {
                    if self.ix.strength(*i, c) >= 2 {
                        e.mix[c as usize] += 1;
                    }
                }
            }
        }
        let mut v: Vec<(&str, C)> = m.into_iter().collect();
        v.sort_by(|a, b| b.1.items.cmp(&a.1.items).then(a.0.cmp(b.0)));
        let sets: Vec<(&str, &HashSet<u32>)> = v.iter().take(40).map(|x| (x.0, &x.1.voices)).collect();
        let shared = |n: &str, s: &HashSet<u32>| {
            sets.iter()
                .filter(|(o, _)| *o != n)
                .map(|(o, x)| (x.intersection(s).count(), *o))
                .filter(|x| x.0 >= 2)
                .max()
                .map(|(c, o)| json!({"name": o, "voices": c}))
        };
        let rows: Vec<Value> = v.iter().take(limit).map(|(n, c)| { let mut s = c.scores.clone(); s.sort(); json!({"name": n, "src": c.src, "items": c.items, "voices": c.voices.len(), "median": s[s.len() / 2], "last": c.last, "signals": CATEGORIES.iter().zip(c.mix).map(|(a, b)| json!([a, b])).collect::<Vec<_>>(), "shared": shared(n, &c.voices)}) }).collect();
        json!({"scope": ids.len(), "total": v.len(), "communities": rows, "notes": query.notes})
    }

    pub fn overview(&self) -> Value {
        let mut by: HashMap<&str, u32> = HashMap::new();
        let (mut lo, mut hi, mut expiring) = (i64::MAX, 0, 0);
        let covered: Vec<&Doc> =
            self.docs.iter().enumerate().filter(|(i, _)| self.reach.is_none_or(|r| r.on[*i])).map(|x| x.1).collect();
        for d in &covered {
            *by.entry(&d.src).or_default() += 1;
            if d.created > 0 {
                lo = lo.min(d.created);
                hi = hi.max(d.created);
            }
            if d.expires > 0 {
                expiring += 1;
            }
        }
        let mut by: Vec<(&str, u32)> = by.into_iter().collect();
        by.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        json!({"items": self.docs.len(), "covered": covered.len(), "voices": voices(covered.iter().copied()), "threads": covered.iter().map(|d| d.thread.as_str()).collect::<HashSet<_>>().len(), "sources": by, "from": if hi == 0 { 0 } else { lo }, "to": hi, "copies": self.ix.copy_of.iter().filter(|c| **c != u32::MAX).count(), "suspicious": self.ix.suspicious.iter().filter(|x| **x).count(), "expiring": expiring})
    }
}

pub struct Theme {
    pub label: String,
    pub key: String,
    pub docs: Vec<u32>,
    pub voices: usize,
    weight: f32,
}

fn key_of(s: &str) -> String {
    tokenize(s).iter().map(|t| stem(&t.text)).collect::<Vec<_>>().join(" ")
}

/// "switched from A to B", "ditched A for B", "replaced A with B": which name was left for which.
fn moved(t: &[Token], at: &[(usize, usize, usize)]) -> Option<(usize, usize)> {
    const GO: [&str; 21] = [
        "switched",
        "switching",
        "switch",
        "moved",
        "moving",
        "move",
        "migrated",
        "migrating",
        "migrate",
        "jumped",
        "went",
        "going",
        "gone",
        "came",
        "coming",
        "converted",
        "transitioned",
        "transitioning",
        "back",
        "changed",
        "swapped",
    ];
    const DROP: [&str; 13] = [
        "ditched",
        "ditching",
        "dropped",
        "dropping",
        "dumped",
        "left",
        "leaving",
        "abandoned",
        "quit",
        "replaced",
        "replacing",
        "swapped",
        "traded",
    ];
    let nobody = usize::MAX;
    if t.iter().any(|x| matches!(x.text.as_str(), "not" | "won't" | "wouldn't" | "don't" | "never" | "didn't")) {
        return None;
    }
    let before = |p: usize, words: &[&str]| {
        p > 0
            && (words.contains(&t[p - 1].text.as_str())
                || (p > 1
                    && matches!(t[p - 1].text.as_str(), "the" | "using" | "my" | "just" | "plain" | "regular")
                    && words.contains(&t[p - 2].text.as_str())))
    };
    let from = at.iter().find(|(p, _, _)| before(*p, &["from"]));
    let to = at.iter().find(|(p, _, _)| before(*p, &["to"]));
    if t.iter().any(|x| GO.contains(&x.text.as_str())) {
        match (from, to) {
            (Some(a), Some(b)) if a.2 != b.2 => return Some((a.2, b.2)),
            (Some(a), None) => return Some((a.2, nobody)),
            (None, Some(b)) => {
                let go = t.iter().position(|x| GO.contains(&x.text.as_str()))?;
                if b.0 > go && b.0 - go <= 4 {
                    return Some((nobody, b.2));
                }
            }
            _ => {}
        }
    }
    if t.iter().any(|x| DROP.contains(&x.text.as_str())) {
        let lost = at.iter().find(|(p, _, _)| before(*p, &DROP));
        let won = at.iter().find(|(p, _, _)| before(*p, &["for", "with"]));
        match (lost, won) {
            (Some(a), Some(b)) if a.2 != b.2 => return Some((a.2, b.2)),
            (Some(a), None) => return Some((a.2, nobody)),
            _ => {}
        }
    }
    None
}

enum Unit {
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

impl Unit {
    fn name(&self) -> &'static str {
        match self {
            Unit::Day => "day",
            Unit::Week => "week",
            Unit::Month => "month",
            Unit::Quarter => "quarter",
            Unit::Year => "year",
        }
    }
    fn floor(&self, t: i64) -> i64 {
        let (y, m, _) = civil(t);
        match self {
            Unit::Day => t.div_euclid(86400) * 86400,
            Unit::Week => {
                let d = t.div_euclid(86400);
                (d - (d + 3).rem_euclid(7)) * 86400
            }
            Unit::Month => days_from_civil(y, m, 1) * 86400,
            Unit::Quarter => days_from_civil(y, (m - 1) / 3 * 3 + 1, 1) * 86400,
            Unit::Year => days_from_civil(y, 1, 1) * 86400,
        }
    }
    fn next(&self, t: i64) -> i64 {
        let (y, m, _) = civil(t);
        let add = |k: i64| {
            let z = m - 1 + k;
            days_from_civil(y + z / 12, z % 12 + 1, 1) * 86400
        };
        match self {
            Unit::Day => t + 86400,
            Unit::Week => t + 7 * 86400,
            Unit::Month => add(1),
            Unit::Quarter => add(3),
            Unit::Year => add(12),
        }
    }
    fn label(&self, t: i64) -> String {
        const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        let (y, m, d) = civil(t);
        match self {
            Unit::Day | Unit::Week => format!("{d} {} {y}", M[m as usize - 1]),
            Unit::Month => format!("{} {y}", M[m as usize - 1]),
            Unit::Quarter => format!("Q{} {y}", (m - 1) / 3 + 1),
            Unit::Year => y.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::tests::doc;

    fn with<R>(docs: Vec<Doc>, f: impl Fn(View) -> R) -> R {
        let w = Words::load();
        let ix = Index::build(&docs, &w);
        f(View { docs: &docs, ix: &ix, words: &w, now: 1_760_000_000, reach: None })
    }

    fn corpus() -> Vec<Doc> {
        let mut v = vec![
            doc("1", "Obsidian Sync is too expensive", "I switched from Evernote to Obsidian last year. The mobile app drives me crazy though.", 40),
            doc("2", "", "Ditched Evernote for Obsidian. The mobile app is slow but I love the graph view.", 12),
            doc("3", "", "The mobile app keeps crashing on Android. Is there a way to fix it?", 8),
            doc("4", "", "Evernote is terrible now, prices went up again. The graph view in Obsidian is excellent.", 90),
            doc("5", "", "Graph view is pretty but I never use it. See https://github.com/logseq/logseq and https://joplinapp.org/help", 3),
            doc("6", "", "I moved back to Evernote because the mobile app is reliable", 1),
        ];
        for (i, d) in v.iter_mut().enumerate() {
            d.created += i as i64 * 20 * 86400;
        }
        v
    }

    #[test]
    fn themes_find_shared_phrases_not_filler() {
        with(corpus(), |v| {
            let t = v.themes("", &[], 10);
            let names: Vec<String> =
                t["themes"].as_array().unwrap().iter().map(|x| x["label"].as_str().unwrap().to_lowercase()).collect();
            assert!(names.contains(&"mobile app".to_string()), "{names:?}");
            assert!(names.contains(&"graph view".to_string()), "{names:?}");
            assert!(!names.iter().any(|n| n == "app" || n == "mobile" || n == "github"), "{names:?}");
            let t = v.themes("", &["mobile app".into()], 10);
            assert!(!t.to_string().contains("\"label\":\"mobile app\""));
        });
    }

    #[test]
    fn signals_count_people_and_quote_them() {
        with(corpus(), |v| {
            let s = v.signals("", Some(0), 0, 10);
            assert!(s["summary"][0]["items"].as_u64().unwrap() >= 3);
            let first = s["quotes"]["items"][0].to_string();
            assert!(first.contains("\"m\":\"complaint\""), "{first}");
        });
    }

    #[test]
    fn comparison_tracks_mood_and_moves() {
        with(corpus(), |v| {
            let c = v.compare("", &["Obsidian".into(), "Evernote".into(), "".into()]);
            assert_eq!(c["rows"].as_array().unwrap().len(), 2);
            let ev = &c["rows"][1];
            assert!(ev["negative"].as_u64() > ev["positive"].as_u64().map(|x| x.saturating_sub(1)), "{ev}");
            let m = c["moves"].as_array().unwrap();
            assert!(m.iter().any(|x| x["from"] == "Evernote" && x["to"] == "Obsidian" && x["voices"] == 2), "{m:?}");
            assert!(m.iter().any(|x| x["from"].is_null() && x["to"] == "Evernote"), "{m:?}");
        });
    }

    #[test]
    fn links_communities_trends_overview() {
        with(corpus(), |v| {
            let l = v.links("", 10);
            assert_eq!(l["total"], 0); // doc() bypasses the importer, so no links were harvested
            assert_eq!(v.communities("", 5)["communities"][0]["items"], 6);
            let t = v.trends("", &["evernote".into()], &[]);
            assert_eq!(t["unit"], "week");
            let sum = |k: usize| {
                t["series"][k]["values"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap()).sum::<u64>()
            };
            assert_eq!((sum(0), sum(1)), (6, 4));
            assert_eq!(v.overview()["items"], 6);
        });
    }

    #[test]
    fn buckets_have_no_gaps() {
        for u in [Unit::Day, Unit::Week, Unit::Month, Unit::Quarter, Unit::Year] {
            let mut t = u.floor(1_700_000_000);
            for _ in 0..30 {
                let n = u.next(t);
                assert!(n > t);
                assert_eq!(u.floor(n), n);
                assert_eq!(u.floor(n - 1), t);
                t = n;
            }
        }
    }

    #[test]
    fn youtube_items_are_readable_but_not_counted() {
        let mut d = corpus();
        d[2].src = "youtube".into();
        with(d, |v| {
            assert_eq!(v.search("android", Sort::Relevance, 0, 9)["total"], 1);
            assert_eq!(v.signals("android", None, 0, 0)["scope"], 0);
        });
    }

    #[test]
    fn empty_collection_is_fine() {
        with(vec![], |v| {
            v.overview();
            v.themes("", &[], 5);
            v.trends("", &[], &[]);
            v.signals("x", Some(1), 0, 5);
            v.compare("", &["a".into()]);
            v.links("", 5);
            v.communities("", 5);
            v.thread("nope", "");
        });
    }
}
