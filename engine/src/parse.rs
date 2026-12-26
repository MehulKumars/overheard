//! Importers. Each one turns a file or an API reply into `Doc`s.

use crate::doc::{fnv, Doc};
use crate::text::{self, attr, from_html, from_markdown, has_class, is_void, parse_date, tidy, unescape, Ev, Html};
use serde_json::Value;

/// What the caller knows that the data itself may not say.
#[derive(Clone, Default)]
pub struct Hint {
    pub name: String,
    pub site: String,
    pub url: String,
    pub title: String,
    pub salt: Option<u64>,
    pub now: i64,
}

#[derive(Default)]
pub struct Sink {
    pub docs: Vec<Doc>,
    /// Items whose author or a moderator removed them.
    pub deleted: usize,
    pub empty: usize,
    /// Reddit ids that arrived without text (saved posts from an account export).
    pub lookup: Vec<String>,
    /// What we recognised, in words for the person importing.
    pub label: String,
}

impl Sink {
    fn add(&mut self, mut d: Doc) {
        let gone = |s: &str| {
            matches!(
                s.trim(),
                "[deleted]" | "[removed]" | "[deleted by user]" | "[ Removed by Reddit ]" | "[flagged]" | "[dead]"
            )
        };
        if gone(&d.body) || gone(&d.title) {
            if d.kind == "post" && !d.title.is_empty() && !gone(&d.title) {
                d.body.clear();
            } else {
                self.deleted += 1;
                return;
            }
        }
        if d.title.is_empty() && d.body.is_empty() {
            self.empty += 1;
            return;
        }
        if d.thread.is_empty() {
            d.thread = if d.kind == "post" { d.id.clone() } else { d.parent.clone() };
        }
        self.docs.push(d);
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn n(v: &Value, k: &str) -> i64 {
    match v.get(k) {
        Some(Value::Number(x)) => x.as_i64().or_else(|| x.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(x)) => x.replace(',', "").parse::<f64>().map(|f| f as i64).unwrap_or(0),
        _ => 0,
    }
}

fn when(v: &Value, k: &str) -> i64 {
    match v.get(k) {
        Some(Value::String(x)) => parse_date(x).unwrap_or(0),
        Some(Value::Number(x)) => parse_date(&x.to_string()).unwrap_or(0),
        _ => 0,
    }
}

fn id_text(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(x)) => x.clone(),
        Some(Value::Number(x)) => x.to_string(),
        _ => String::new(),
    }
}

pub fn voice(salt: Option<u64>, src: &str, name: &str) -> u32 {
    let Some(salt) = salt else { return 0 };
    if name.is_empty() || matches!(name, "[deleted]" | "[removed]" | "None") {
        return 0;
    }
    (fnv(salt, &format!("{src}/{}", name.to_ascii_lowercase())) as u32).max(1)
}

fn bot(name: &str) -> bool {
    matches!(
        name,
        "AutoModerator" | "RemindMeBot" | "sneakpeekbot" | "github-actions[bot]" | "stale[bot]" | "dependabot[bot]"
    ) || name.ends_with("[bot]")
}

// ---------------------------------------------------------------- JSON, any shape

pub fn json(v: &Value, h: &Hint, out: &mut Sink) {
    walk(v, h, out, "");
}

/// Walk whatever arrived, picking out the objects we know and looking inside the rest.
fn walk(v: &Value, h: &Hint, out: &mut Sink, thread: &str) {
    match v {
        Value::Array(a) => {
            for x in a {
                walk(x, h, out, thread);
            }
        }
        Value::Object(o) => {
            if s(v, "kind") == "more" {
                return;
            }
            let known = bluesky(v, h, out)
                .or_else(|| appstore(v, h, out))
                .or_else(|| reddit(v, h, out, thread))
                .or_else(|| hackernews(v, h, out))
                .or_else(|| stackexchange(v, h, out))
                .or_else(|| lemmy(v, h, out))
                .or_else(|| youtube(v, h, out))
                .or_else(|| github(v, h, out))
                .or_else(|| discourse(v, h, out));
            if let Some((_, thread_id)) = known {
                for k in ["replies", "children"] {
                    if let Some(x) = o.get(k).filter(|x| x.is_object() || x.is_array()) {
                        walk(x, h, out, &thread_id);
                    }
                }
                return;
            }
            let mut found = false;
            for k in [
                "data", "children", "hits", "items", "posts", "comments", "answers", "results", "replies", "docs",
                "thread",
            ] {
                if let Some(x) = o.get(k).filter(|x| x.is_object() || x.is_array()) {
                    found = true;
                    walk(x, h, out, thread);
                }
            }
            if !found {
                generic(v, h, out);
            }
        }
        _ => {}
    }
}

type Known = Option<(String, String)>;

fn reddit(v: &Value, h: &Hint, out: &mut Sink, thread: &str) -> Known {
    let id = s(v, "id").trim_start_matches("t3_").trim_start_matches("t1_");
    if id.is_empty() || !(v.get("created_utc").is_some() || v.get("subreddit").is_some() || v.get("link_id").is_some())
    {
        return None;
    }
    if v.pointer("/_meta/was_deleted_later").and_then(Value::as_bool) == Some(true) {
        out.deleted += 1;
        return Some((String::new(), String::new()));
    }
    let sub = s(v, "subreddit");
    let author = s(v, "author");
    let base = Doc {
        src: "reddit".into(),
        community: if sub.is_empty() { String::new() } else { format!("r/{sub}") },
        voice: voice(h.salt, "reddit", author),
        score: n(v, "score"),
        created: when(v, "created_utc"),
        ..Doc::default()
    };
    if v.get("body").is_some() && v.get("title").is_none_or(Value::is_null) {
        let link = match s(v, "link_id") {
            "" => thread.trim_start_matches("reddit:").to_string(),
            l => with_prefix(l, "t3_"),
        };
        let did = format!("reddit:t1_{id}");
        let tid = if link.is_empty() { String::new() } else { format!("reddit:{link}") };
        if bot(author) {
            return Some((did, tid));
        }
        let (body, links) = from_markdown(s(v, "body"));
        let parent = match v.get("parent_id") {
            Some(Value::String(p)) if p.starts_with("t1_") || p.starts_with("t3_") => format!("reddit:{p}"),
            _ => tid.clone(),
        };
        let url = match s(v, "permalink") {
            "" => format!("https://www.reddit.com/comments/{}/_/{id}/", link.trim_start_matches("t3_")),
            p => reddit_url(p),
        };
        out.label = "Reddit posts and comments".into();
        out.add(Doc {
            id: did.clone(),
            kind: "comment".into(),
            body,
            links,
            parent,
            thread: tid.clone(),
            context: unescape(s(v, "link_title")),
            url,
            ..base
        });
        return Some((did, tid));
    }
    if v.get("title").is_some() {
        let did = format!("reddit:t3_{id}");
        let (body, mut links) = from_markdown(s(v, "selftext"));
        let target = unescape(s(v, "url"));
        if target.starts_with("http") && !target.contains("reddit.com/") && !target.contains("redd.it/") {
            links.insert(0, target);
        }
        let url = match s(v, "permalink") {
            "" => format!("https://www.reddit.com/comments/{id}/"),
            p => reddit_url(p),
        };
        out.label = "Reddit posts and comments".into();
        out.add(Doc {
            id: did.clone(),
            kind: "post".into(),
            title: tidy(&unescape(s(v, "title"))),
            body,
            links,
            replies: n(v, "num_comments").max(0) as u32,
            url,
            ..base
        });
        return Some((did.clone(), did));
    }
    None
}

fn with_prefix(id: &str, p: &str) -> String {
    if id.starts_with(p) {
        id.into()
    } else {
        format!("{p}{id}")
    }
}
fn reddit_url(p: &str) -> String {
    if p.starts_with("http") {
        p.into()
    } else {
        format!("https://www.reddit.com{p}")
    }
}

fn hackernews(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let hit = v.get("objectID").is_some()
        && (v.get("_tags").is_some() || v.get("story_id").is_some() || v.get("points").is_some());
    let item = v.get("created_at_i").is_some() && v.get("children").is_some();
    if !hit && !item {
        return None;
    }
    let id = if hit { id_text(v, "objectID") } else { id_text(v, "id") };
    let comment = v.get("comment_text").is_some_and(Value::is_string) || s(v, "type") == "comment";
    let raw =
        [s(v, "comment_text"), s(v, "story_text"), s(v, "text")].into_iter().find(|x| !x.is_empty()).unwrap_or("");
    let (body, mut links) = from_html(raw);
    let did = format!("hn:{id}");
    let story = id_text(v, "story_id");
    let thread = if comment && !story.is_empty() { format!("hn:{story}") } else { did.clone() };
    if !comment {
        let u = s(v, "url");
        if u.starts_with("http") {
            links.insert(0, u.into());
        }
    }
    out.label = "Hacker News".into();
    out.add(Doc {
        id: did.clone(),
        src: "hackernews".into(),
        kind: if comment { "comment" } else { "post" }.into(),
        community: "Hacker News".into(),
        voice: voice(h.salt, "hn", s(v, "author")),
        title: if comment { String::new() } else { unescape(s(v, "title")) },
        context: if comment { unescape(s(v, "story_title")) } else { String::new() },
        body,
        links,
        score: n(v, "points"),
        replies: n(v, "num_comments").max(0) as u32,
        created: when(v, "created_at_i"),
        url: format!("https://news.ycombinator.com/item?id={id}"),
        parent: if comment {
            let p = id_text(v, "parent_id");
            if p.is_empty() {
                thread.clone()
            } else {
                format!("hn:{p}")
            }
        } else {
            String::new()
        },
        thread: thread.clone(),
        ..Doc::default()
    });
    Some((did, thread))
}

fn stackexchange(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let answer = v.get("answer_id").is_some();
    if !answer && !(v.get("question_id").is_some() && v.get("title").is_some()) {
        return None;
    }
    let q = id_text(v, "question_id");
    let link = s(v, "link");
    let host = link.split("//").nth(1).and_then(|r| r.split('/').next()).unwrap_or("");
    let site = if !host.is_empty() {
        host.to_string()
    } else if h.site.contains('.') {
        h.site.clone()
    } else if h.site == "stackoverflow" || h.site == "superuser" || h.site == "serverfault" || h.site == "askubuntu" {
        format!("{}.com", h.site)
    } else {
        format!("{}.stackexchange.com", h.site)
    };
    let (body, links) = from_html(s(v, "body"));
    let qid = format!("se:{site}/q{q}");
    let author = v.get("owner").map(|o| s(o, "display_name")).unwrap_or("");
    let id = if answer { format!("se:{site}/a{}", id_text(v, "answer_id")) } else { qid.clone() };
    out.label = "Stack Exchange".into();
    out.add(Doc {
        id: id.clone(),
        src: "stackexchange".into(),
        kind: if answer { "answer" } else { "post" }.into(),
        community: site.clone(),
        voice: voice(h.salt, "se", author),
        title: if answer { String::new() } else { unescape(s(v, "title")) },
        context: if answer { unescape(s(v, "title")) } else { String::new() },
        body,
        links,
        score: n(v, "score"),
        replies: n(v, "answer_count").max(0) as u32,
        created: when(v, "creation_date"),
        url: if answer {
            format!("https://{site}/a/{}", id_text(v, "answer_id"))
        } else if link.is_empty() {
            format!("https://{site}/q/{q}")
        } else {
            link.into()
        },
        parent: if answer { qid.clone() } else { String::new() },
        thread: qid.clone(),
        ..Doc::default()
    });
    Some((id, qid))
}

fn lemmy(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let (post, comment) = (v.get("post")?, v.get("comment"));
    let counts = v.get("counts")?;
    let host = |u: &str| u.split("//").nth(1).and_then(|r| r.split('/').next()).unwrap_or("").to_string();
    let com = v.get("community");
    let community = com
        .map(|c| {
            let ho = host(s(c, "actor_id"));
            if ho.is_empty() {
                s(c, "name").to_string()
            } else {
                format!("{}@{ho}", s(c, "name"))
            }
        })
        .unwrap_or_default();
    let creator = v.get("creator");
    let who = creator.map(|c| format!("{}@{}", s(c, "name"), host(s(c, "actor_id")))).unwrap_or_default();
    let ap = if s(post, "ap_id").is_empty() {
        format!("https://{}/post/{}", h.site, id_text(post, "id"))
    } else {
        s(post, "ap_id").to_string()
    };
    // Lemmy describes nesting with the server's own numbers, so ids are built from those.
    let home = if h.site.is_empty() { host(&ap) } else { h.site.clone() };
    let pid = format!("lemmy:{home}/p{}", id_text(post, "id"));
    let voice = voice(h.salt, "lemmy", who.trim_end_matches('@'));
    out.label = "Lemmy".into();
    if creator.and_then(|c| c.get("bot_account")).and_then(Value::as_bool) == Some(true) {
        return Some((pid.clone(), pid));
    }
    let dead = |x: &Value| ["deleted", "removed"].iter().any(|k| x.get(*k).and_then(Value::as_bool) == Some(true));
    if let Some(c) = comment {
        let id = format!("lemmy:{home}/c{}", id_text(c, "id"));
        // "0.12.34" means comment 34 answers comment 12. "0.12" answers the post.
        let above = s(c, "path").rsplit('.').nth(1).filter(|x| *x != "0" && !x.is_empty());
        let parent = above.map(|x| format!("lemmy:{home}/c{x}")).unwrap_or_else(|| pid.clone());
        if dead(c) {
            out.deleted += 1;
            return Some((id, pid));
        }
        let (body, links) = from_markdown(s(c, "content"));
        out.add(Doc {
            id: id.clone(),
            src: "lemmy".into(),
            kind: "comment".into(),
            community,
            voice,
            body,
            links,
            context: s(post, "name").into(),
            score: n(counts, "score"),
            replies: n(counts, "child_count").max(0) as u32,
            created: when(c, "published"),
            url: s(c, "ap_id").into(),
            parent,
            thread: pid.clone(),
            ..Doc::default()
        });
        return Some((id, pid));
    }
    if dead(post) {
        out.deleted += 1;
        return Some((pid.clone(), pid));
    }
    let (body, mut links) = from_markdown(s(post, "body"));
    if s(post, "url").starts_with("http") {
        links.insert(0, s(post, "url").into());
    }
    out.add(Doc {
        id: pid.clone(),
        src: "lemmy".into(),
        kind: "post".into(),
        community,
        voice,
        title: s(post, "name").into(),
        body,
        links,
        score: n(counts, "score"),
        replies: n(counts, "comments").max(0) as u32,
        created: when(post, "published"),
        url: ap,
        ..Doc::default()
    });
    Some((pid.clone(), pid))
}

/// A post from Bluesky's search, or one branch of a conversation.
fn bluesky(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let p = v.get("post").filter(|p| p.is_object()).unwrap_or(v);
    let uri = s(p, "uri");
    let (did, key) = uri.strip_prefix("at://")?.split_once("/app.bsky.feed.post/")?;
    let id_of = |u: &str| {
        u.strip_prefix("at://").and_then(|x| x.split_once("/app.bsky.feed.post/")).map(|(a, b)| format!("bsky:{a}/{b}"))
    };
    let id = format!("bsky:{did}/{key}");
    let rec = p.get("record")?;
    let reply = |k: &str| rec.get("reply").and_then(|r| r.get(k)).and_then(|r| id_of(s(r, "uri")));
    let thread = reply("root").unwrap_or_else(|| id.clone());
    out.label = "Bluesky".into();
    // Some people ask not to be shown outside Bluesky, and some posts are marked as adult.
    let labelled = [Some(p), p.get("author"), rec.get("labels")].into_iter().flatten().any(|x| {
        ["labels", "values"].iter().filter_map(|k| x.get(*k)?.as_array()).flatten().any(|l| {
            matches!(
                s(l, "val"),
                "!no-unauthenticated"
                    | "!hide"
                    | "!takedown"
                    | "porn"
                    | "sexual"
                    | "nudity"
                    | "graphic-media"
                    | "gore"
                    | "spam"
            )
        })
    });
    if labelled {
        out.empty += 1;
        return Some((id, thread));
    }
    let author = p.get("author");
    let mut links = Vec::new();
    let facets = rec.get("facets").and_then(Value::as_array).into_iter().flatten();
    for f in facets.filter_map(|f| f.get("features")?.as_array()).flatten() {
        if s(f, "uri").starts_with("http") {
            links.push(s(f, "uri").to_string());
        }
    }
    if let Some(u) =
        rec.get("embed").and_then(|e| e.get("external")).map(|e| s(e, "uri")).filter(|u| u.starts_with("http"))
    {
        if !links.iter().any(|l| l == u) {
            links.push(u.into());
        }
    }
    out.add(Doc {
        id: id.clone(),
        src: "bluesky".into(),
        kind: if thread == id { "post" } else { "comment" }.into(),
        community: "Bluesky".into(),
        voice: voice(h.salt, "bsky", author.map(|a| s(a, "did")).unwrap_or(did)),
        body: tidy(s(rec, "text")),
        links,
        score: n(p, "likeCount"),
        replies: n(p, "replyCount").max(0) as u32,
        created: when(rec, "createdAt").min(if h.now > 0 { h.now } else { i64::MAX }),
        // The account's permanent id works in links, so the handle never needs storing.
        url: format!("https://bsky.app/profile/{did}/post/{key}"),
        parent: reply("parent").unwrap_or_default(),
        thread: thread.clone(),
        ..Doc::default()
    });
    Some((id, thread))
}

/// One app and its recent reviews, gathered by the page from Apple's public feed.
fn appstore(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let app = v.get("appstore")?;
    let id = format!("app:{}", id_text(app, "id"));
    let label = |x: &Value, k: &str| x.get(k).map(|y| s(y, "label")).unwrap_or("").to_string();
    let mut reviews = Vec::new();
    for x in v.get("entries").and_then(Value::as_array).into_iter().flatten() {
        let stars: u8 = label(x, "im:rating").parse().unwrap_or(0);
        if stars == 0 {
            continue;
        }
        let (title, text) = (tidy(&label(x, "title")), tidy(&label(x, "content")));
        let ends = title.ends_with(['.', '!', '?', '…']);
        reviews.push(Doc {
            id: format!("{id}/{}", label(x, "id")),
            src: "appstore".into(),
            kind: "comment".into(),
            community: "App Store".into(),
            voice: voice(h.salt, "app", &x.get("author").map(|a| label(a, "name")).unwrap_or_default()),
            body: if title.is_empty() || text.starts_with(&title) {
                text
            } else {
                format!("{title}{}\n{text}", if ends { "" } else { "." })
            },
            stars,
            score: label(x, "im:voteSum").parse().unwrap_or(0),
            created: parse_date(&label(x, "updated")).unwrap_or(0),
            url: s(app, "url").into(),
            parent: id.clone(),
            thread: id.clone(),
            ..Doc::default()
        });
    }
    out.label = "App Store reviews".into();
    if reviews.is_empty() {
        return Some((id.clone(), id));
    }
    let many = reviews.len();
    let mean = reviews.iter().map(|r| r.stars as f64).sum::<f64>() / many as f64;
    out.add(Doc {
        id: id.clone(),
        src: "appstore".into(),
        kind: "post".into(),
        community: "App Store".into(),
        title: s(app, "name").into(),
        body: format!("{many} recent reviews, {mean:.1} out of 5 on average."),
        replies: many as u32,
        created: reviews.iter().map(|r| r.created).max().unwrap_or(0),
        url: s(app, "url").into(),
        ..Doc::default()
    });
    for r in reviews {
        out.add(r);
    }
    Some((id.clone(), id))
}

fn github(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let url = s(v, "html_url");
    let path = url.strip_prefix("https://github.com/")?;
    let mut parts = path.split('/');
    let repo = format!("{}/{}", parts.next()?, parts.next()?);
    let comment = path.contains("#issuecomment-") || path.contains("#discussioncomment-");
    if !comment && v.get("title").is_none() {
        return None;
    }
    if v.get("body").is_none() && v.get("number").is_none() {
        return None;
    }
    let thread = format!("gh:{}", path.split('#').next().unwrap_or(path));
    let id = if comment { format!("gh:{path}") } else { thread.clone() };
    let author = v.get("user").map(|u| s(u, "login")).unwrap_or("");
    out.label = "GitHub issues".into();
    if bot(author) {
        return Some((id, thread));
    }
    // Issue templates hide their instructions in HTML comments.
    let mut raw = s(v, "body").replace("\r\n", "\n");
    while let Some(a) = raw.find("<!--") {
        let b = raw[a..].find("-->").map(|p| a + p + 3).unwrap_or(raw.len());
        raw.replace_range(a..b, "");
    }
    let (body, links) = from_markdown(&raw);
    out.add(Doc {
        id: id.clone(),
        src: "github".into(),
        kind: if comment { "comment" } else { "post" }.into(),
        community: repo,
        voice: voice(h.salt, "gh", author),
        title: if comment { String::new() } else { s(v, "title").into() },
        body,
        links,
        score: v.get("reactions").map(|r| n(r, "+1") + n(r, "heart") - n(r, "-1")).unwrap_or(0),
        replies: n(v, "comments").max(0) as u32,
        created: when(v, "created_at"),
        url: url.into(),
        parent: if comment { thread.clone() } else { String::new() },
        thread: thread.clone(),
        ..Doc::default()
    });
    Some((id, thread))
}

fn youtube(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let kind = s(v, "kind");
    if !kind.starts_with("youtube#") {
        return None;
    }
    let expires = if h.now > 0 { h.now + 30 * 86400 } else { 0 };
    let sn = v.get("snippet");
    match kind {
        "youtube#commentThread" | "youtube#comment" => {
            let (top, thread_replies) = if kind == "youtube#commentThread" {
                (sn?.get("topLevelComment")?, n(sn?, "totalReplyCount"))
            } else {
                (v, 0)
            };
            let c = top.get("snippet")?;
            let vid =
                if s(c, "videoId").is_empty() { sn.map(|x| s(x, "videoId")).unwrap_or("") } else { s(c, "videoId") };
            let id = s(top, "id");
            let plain = !s(c, "textOriginal").is_empty();
            let (body, links) = from_html(&if plain {
                s(c, "textOriginal").replace('&', "&amp;").replace('<', "&lt;").replace('\n', "<br>")
            } else {
                s(c, "textDisplay").to_string()
            });
            let thread = format!("yt:{vid}");
            let parent = match s(c, "parentId") {
                "" => thread.clone(),
                p => format!("yt:{vid}/{p}"),
            };
            let did = format!("yt:{vid}/{id}");
            out.label = "YouTube comments".into();
            out.add(Doc {
                id: did.clone(),
                src: "youtube".into(),
                kind: "comment".into(),
                community: if h.site.is_empty() { "YouTube".into() } else { h.site.clone() },
                voice: voice(h.salt, "yt", s(c, "authorDisplayName")),
                body,
                links,
                context: h.title.clone(),
                score: n(c, "likeCount"),
                replies: thread_replies.max(0) as u32,
                created: when(c, "publishedAt"),
                url: format!("https://www.youtube.com/watch?v={vid}&lc={id}"),
                parent,
                thread: thread.clone(),
                expires,
                ..Doc::default()
            });
            if let Some(r) = v.get("replies").and_then(|r| r.get("comments")).and_then(Value::as_array) {
                for x in r {
                    youtube(x, h, out);
                }
            }
            Some((String::new(), thread))
        }
        "youtube#video" => {
            let (x, id) = (sn?, s(v, "id"));
            let (body, links) = from_markdown(s(x, "description"));
            let did = format!("yt:{id}");
            let st = v.get("statistics").cloned().unwrap_or(Value::Null);
            out.label = "YouTube videos".into();
            out.add(Doc {
                id: did.clone(),
                src: "youtube".into(),
                kind: "post".into(),
                community: s(x, "channelTitle").into(),
                title: unescape(s(x, "title")),
                body,
                links,
                score: n(&st, "likeCount"),
                replies: n(&st, "commentCount").max(0) as u32,
                created: when(x, "publishedAt"),
                url: format!("https://www.youtube.com/watch?v={id}"),
                expires,
                ..Doc::default()
            });
            Some((did.clone(), did))
        }
        _ => None,
    }
}

fn discourse(v: &Value, h: &Hint, out: &mut Sink) -> Known {
    let posts = v.pointer("/post_stream/posts")?.as_array()?;
    let (title, topic) = (unescape(s(v, "title")), id_text(v, "id"));
    let host = if h.site.is_empty() { "forum" } else { &h.site };
    let slug = s(v, "slug");
    let thread = format!("dc:{host}/{topic}");
    out.label = "Discourse forum topic".into();
    for p in posts {
        let num = n(p, "post_number");
        let (body, links) = from_html(s(p, "cooked"));
        let likes = p
            .get("actions_summary")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().find(|x| n(x, "id") == 2))
            .map(|x| n(x, "count"))
            .unwrap_or(0);
        let first = num <= 1;
        let to = n(p, "reply_to_post_number");
        out.add(Doc {
            id: if first { thread.clone() } else { format!("{thread}/{num}") },
            src: "discourse".into(),
            kind: if first { "post" } else { "comment" }.into(),
            community: host.into(),
            voice: voice(h.salt, "dc", s(p, "username")),
            title: if first { title.clone() } else { String::new() },
            context: if first { String::new() } else { title.clone() },
            body,
            links,
            score: likes,
            replies: if first { (posts.len() - 1) as u32 } else { n(p, "reply_count").max(0) as u32 },
            created: when(p, "created_at"),
            url: if h.site.is_empty() { String::new() } else { format!("https://{host}/t/{slug}/{topic}/{num}") },
            parent: if first {
                String::new()
            } else if to > 1 {
                format!("{thread}/{to}")
            } else {
                thread.clone()
            },
            thread: thread.clone(),
            ..Doc::default()
        });
    }
    Some((String::new(), thread))
}

const BODY_KEYS: [&str; 13] = [
    "body",
    "text",
    "content",
    "comment",
    "review",
    "review_text",
    "message",
    "feedback",
    "answer",
    "response",
    "description",
    "quote",
    "verbatim",
];
const TITLE_KEYS: [&str; 5] = ["title", "subject", "summary", "headline", "question"];
const DATE_KEYS: [&str; 8] =
    ["created", "date", "created_at", "timestamp", "time", "published", "submitted_at", "published_at"];
const SCORE_KEYS: [&str; 6] = ["score", "rating", "likes", "votes", "stars", "upvotes"];

/// Our own exports, and any object that has an obvious text field.
fn generic(v: &Value, h: &Hint, out: &mut Sink) {
    if let (true, Ok(d)) = (v.get("src").is_some(), serde_json::from_value::<Doc>(v.clone())) {
        if out.label.is_empty() {
            out.label = "Overheard export".into();
        }
        out.add(d);
        return;
    }
    let Some(o) = v.as_object() else { return };
    let find = |keys: &[&str]| {
        keys.iter().find_map(|k| o.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(n, _)| n.as_str()))
    };
    let (bk, tk) = (find(&BODY_KEYS), find(&TITLE_KEYS));
    if bk.is_none() && tk.is_none() {
        return;
    }
    let raw = bk.map(|k| id_text(v, k)).unwrap_or_default();
    let (body, links) = if raw.contains("</") { from_html(&raw) } else { from_markdown(&raw) };
    let title = tk.map(|k| tidy(&id_text(v, k))).unwrap_or_default();
    let name = if h.name.is_empty() { "Imported file" } else { &h.name };
    let id = format!("file:{:016x}", fnv(0, &format!("{name}\u{1}{title}\u{1}{body}\u{1}{}", o.len())));
    let author = find(&["author", "username", "user", "name", "reviewer"]).map(|k| id_text(v, k)).unwrap_or_default();
    if out.label.is_empty() {
        out.label = "Rows of text".into();
    }
    out.add(Doc {
        id,
        src: "file".into(),
        kind: "post".into(),
        community: name.into(),
        voice: voice(h.salt, name, &author),
        title,
        body,
        links,
        score: find(&SCORE_KEYS).map(|k| n(v, k)).unwrap_or(0),
        created: find(&DATE_KEYS).map(|k| when(v, k)).unwrap_or(0),
        url: find(&["url", "link", "permalink"])
            .map(|k| s(v, k).to_string())
            .filter(|u| u.starts_with("http"))
            .unwrap_or_default(),
        ..Doc::default()
    });
}

// ---------------------------------------------------------------- CSV

pub fn csv_rows(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{FEFF}');
    let head = text.lines().next().unwrap_or("");
    let sep = [',', '\t', ';'].into_iter().max_by_key(|c| head.matches(*c).count()).unwrap_or(',');
    let (mut rows, mut row, mut cell, mut quoted) = (Vec::new(), Vec::new(), String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        if quoted {
            if c == '"' {
                if it.peek() == Some(&'"') {
                    cell.push('"');
                    it.next();
                } else {
                    quoted = false;
                }
            } else {
                cell.push(c);
            }
        } else if c == '"' && cell.is_empty() {
            quoted = true;
        } else if c == sep {
            row.push(std::mem::take(&mut cell));
        } else if c == '\n' {
            row.push(std::mem::take(&mut cell));
            if row.iter().any(|x| !x.trim().is_empty()) {
                rows.push(std::mem::take(&mut row));
            } else {
                row.clear();
            }
        } else if c != '\r' {
            cell.push(c);
        }
    }
    row.push(cell);
    if row.iter().any(|x| !x.trim().is_empty()) {
        rows.push(row);
    }
    rows
}

pub fn csv(text: &str, h: &Hint, out: &mut Sink) -> Result<(), String> {
    let mut rows = csv_rows(text).into_iter();
    let head: Vec<String> =
        rows.next().ok_or("That CSV file is empty.")?.into_iter().map(|c| c.trim().to_lowercase()).collect();
    let col = |k: &str| head.iter().position(|c| c == k);
    let file = h.name.rsplit('/').next().unwrap_or("").to_lowercase();

    // Reddit account export.
    if let (Some(id), Some(perma)) = (col("id"), col("permalink")) {
        let get = |r: &[String], i: Option<usize>| i.and_then(|i| r.get(i)).cloned().unwrap_or_default();
        let comments = file.contains("comment") || col("parent").is_some();
        if col("body").is_none() {
            let prefix = if comments { "t1_" } else { "t3_" };
            for r in rows {
                let x = get(&r, Some(id));
                if !x.is_empty() {
                    out.lookup.push(with_prefix(x.trim(), prefix));
                }
            }
            out.label = if file.contains("saved") {
                "Saved items from your Reddit export"
            } else {
                "Items from your Reddit export"
            }
            .into();
            return Ok(());
        }
        for r in rows {
            let o = serde_json::json!({
                "id": get(&r, Some(id)), "permalink": get(&r, Some(perma)).replace("https://www.reddit.com", ""), "created_utc": parse_date(&get(&r, col("date"))).unwrap_or(0),
                "subreddit": get(&r, col("subreddit")), "author": "me", "url": get(&r, col("url")), "score": 0
            });
            let mut o = o;
            if comments {
                o["body"] = get(&r, col("body")).into();
                let link = get(&r, col("link"));
                if let Some(p) = link.split("/comments/").nth(1).and_then(|x| x.split('/').next()) {
                    o["link_id"] = format!("t3_{p}").into();
                }
            } else {
                o["title"] = get(&r, col("title")).into();
                o["selftext"] = get(&r, col("body")).into();
            }
            reddit(&o, h, out, "");
        }
        out.label = "Your own posts and comments from a Reddit export".into();
        return Ok(());
    }
    if !head.iter().any(|c| BODY_KEYS.contains(&c.as_str()) || TITLE_KEYS.contains(&c.as_str())) {
        // No obvious text column: use the one with the longest average text.
        let rows: Vec<Vec<String>> = rows.collect();
        let len = |i: usize| {
            rows.iter().take(200).map(|r| r.get(i).map_or(0, |c| c.chars().count())).sum::<usize>()
                / rows.len().clamp(1, 200)
        };
        let best = (0..head.len()).max_by_key(|&i| len(i)).filter(|&i| len(i) >= 20);
        let Some(best) = best else {
            return Err(format!(
                "No text column found. The columns are: {}. Rename the one with the text to \"text\" and try again.",
                head.join(", ")
            ));
        };
        for r in rows {
            let mut o = to_object(&head, &r);
            o["text"] = r.get(best).cloned().unwrap_or_default().into();
            generic(&o, h, out);
        }
        return Ok(());
    }
    for r in rows {
        generic(&to_object(&head, &r), h, out);
    }
    Ok(())
}

fn to_object(head: &[String], r: &[String]) -> Value {
    let mut o = serde_json::Map::new();
    for (k, v) in head.iter().zip(r) {
        o.insert(k.clone(), Value::String(v.clone()));
    }
    Value::Object(o)
}

// ---------------------------------------------------------------- saved Reddit pages

struct Open {
    name: String,
    comment: bool,
}

/// A thread saved from the browser with "Save page as". Reads the current site and old.reddit.com.
pub fn reddit_page(html: &str, h: &Hint, out: &mut Sink) -> Result<(), String> {
    if html.contains("<shreddit-comment") || html.contains("<shreddit-post") {
        new_reddit(html, h, out)
    } else if html.contains("data-fullname=\"t3_") || html.contains("data-fullname=\"t1_") {
        old_reddit(html, h, out)
    } else {
        return Err("This page isn't a Reddit thread Overheard can read. Open a single thread, wait for the comments to appear, then save it with Ctrl+S or Cmd+S.".into());
    }
    out.label = "Saved Reddit page".into();
    if out.docs.is_empty() {
        return Err("The page was saved before its posts loaded. Scroll to the comments, then save it again.".into());
    }
    Ok(())
}

fn inner_html(ev: &Ev, buf: &mut String) {
    // Rebuild just enough markup for from_html to keep paragraphs and links.
    match ev {
        Ev::Open { name, attrs, .. } => {
            buf.push('<');
            buf.push_str(name);
            if let Some(x) = attr(attrs, "href") {
                buf.push_str(&format!(" href=\"{}\"", x.replace('&', "&amp;").replace('"', "&quot;")));
            }
            buf.push('>');
        }
        Ev::Close(name) => {
            buf.push_str("</");
            buf.push_str(name);
            buf.push('>');
        }
        Ev::Text(t) => buf.push_str(&t.replace('&', "&amp;").replace('<', "&lt;")),
    }
}

fn new_reddit(html: &str, h: &Hint, out: &mut Sink) {
    let mut posts: Vec<Doc> = Vec::new();
    let mut comments: Vec<(Doc, bool)> = Vec::new();
    let mut open: Vec<Open> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    // (target, depth at which it closes, collected markup); target None = the post body
    let mut grab: Option<(Option<usize>, usize, String)> = None;
    for ev in Html::new(html) {
        if let Some((target, depth, buf)) = grab.as_mut() {
            let closes = matches!(&ev, Ev::Close(_)) && open.len() == *depth;
            if !closes {
                inner_html(&ev, buf);
            } else {
                let (body, links) = from_html(buf);
                match target {
                    Some(i) => {
                        if comments[*i].0.body.is_empty() {
                            comments[*i].0.body = body;
                            comments[*i].0.links = links;
                        }
                    }
                    None => {
                        if let Some(p) = posts.last_mut() {
                            if p.body.is_empty() {
                                p.body = body;
                                p.links.extend(links);
                            }
                        }
                    }
                }
                grab = None;
            }
        }
        match ev {
            Ev::Open { name, attrs, empty } => {
                let get = |k: &str| attr(&attrs, k).unwrap_or("");
                let num = |k: &str| get(k).replace(',', "").parse::<i64>().unwrap_or(0);
                if name == "shreddit-post" {
                    let id = with_prefix(if get("id").is_empty() { get("thingid") } else { get("id") }, "t3_");
                    if id.len() > 3 {
                        let target = get("content-href");
                        posts.push(Doc {
                            id: format!("reddit:{id}"),
                            src: "reddit".into(),
                            kind: "post".into(),
                            community: get("subreddit-prefixed-name").into(),
                            voice: voice(h.salt, "reddit", get("author")),
                            title: tidy(get("post-title")),
                            score: num("score"),
                            replies: num("comment-count").max(0) as u32,
                            created: parse_date(get("created-timestamp")).unwrap_or(0),
                            url: reddit_url(get("permalink")),
                            links: if target.starts_with("http")
                                && !target.contains("reddit.com/")
                                && !target.contains("redd.it/")
                            {
                                vec![target.into()]
                            } else {
                                vec![]
                            },
                            ..Doc::default()
                        });
                    }
                }
                let is_comment = name == "shreddit-comment" && !get("thingid").is_empty();
                if is_comment {
                    let post = posts
                        .last()
                        .map(|p| p.id.clone())
                        .or_else(|| {
                            Some(get("postid"))
                                .filter(|p| !p.is_empty())
                                .map(|p| format!("reddit:{}", with_prefix(p, "t3_")))
                        })
                        .unwrap_or_default();
                    let parent = match get("parentid") {
                        "" => stack.last().map(|&i| comments[i].0.id.clone()).unwrap_or_else(|| post.clone()),
                        p => format!("reddit:{p}"),
                    };
                    let link = get("permalink");
                    let sub = link
                        .split("/r/")
                        .nth(1)
                        .and_then(|x| x.split('/').next())
                        .map(|x| format!("r/{x}"))
                        .or_else(|| posts.last().map(|p| p.community.clone()))
                        .unwrap_or_default();
                    comments.push((
                        Doc {
                            id: format!("reddit:{}", with_prefix(get("thingid"), "t1_")),
                            src: "reddit".into(),
                            kind: "comment".into(),
                            community: sub,
                            voice: voice(h.salt, "reddit", get("author")),
                            score: num("score"),
                            created: parse_date(if get("created").is_empty() {
                                get("created-timestamp")
                            } else {
                                get("created")
                            })
                            .unwrap_or(0),
                            url: reddit_url(link),
                            parent,
                            thread: post,
                            context: posts.last().map(|p| p.title.clone()).unwrap_or_default(),
                            ..Doc::default()
                        },
                        bot(get("author")),
                    ));
                    stack.push(comments.len() - 1);
                }
                if name == "shreddit-comment-action-row" {
                    if let Some(&i) = stack.last() {
                        if comments[i].0.score == 0 {
                            comments[i].0.score = num("score");
                        }
                    }
                }
                if name == "time" || name == "faceplate-timeago" {
                    if let Some(&i) = stack.last() {
                        if comments[i].0.created == 0 {
                            comments[i].0.created =
                                parse_date(if get("datetime").is_empty() { get("ts") } else { get("datetime") })
                                    .unwrap_or(0);
                        }
                    }
                }
                if grab.is_none() && !empty {
                    let (id, slot) = (get("id"), get("slot"));
                    if id.ends_with("-comment-rtjson-content") || slot == "comment" {
                        let named = id
                            .strip_suffix("-comment-rtjson-content")
                            .and_then(|t| comments.iter().rposition(|(c, _)| c.id.ends_with(t)));
                        if let Some(i) = named.or(stack.last().copied()) {
                            grab = Some((Some(i), open.len() + 1, String::new()));
                        }
                    } else if (id.ends_with("-post-rtjson-content") || slot == "text-body") && !posts.is_empty() {
                        grab = Some((None, open.len() + 1, String::new()));
                    }
                }
                if !empty {
                    open.push(Open { name, comment: is_comment });
                } else if is_comment {
                    stack.pop();
                }
            }
            Ev::Close(name) => {
                if let Some(p) = open.iter().rposition(|o| o.name == name) {
                    for o in open.drain(p..) {
                        if o.comment {
                            stack.pop();
                        }
                    }
                    if grab.as_ref().is_some_and(|(_, d, _)| open.len() < d.saturating_sub(1)) {
                        grab = None;
                    }
                }
            }
            Ev::Text(_) => {}
        }
    }
    for p in posts {
        out.add(p);
    }
    for (c, is_bot) in comments {
        if !is_bot {
            out.add(c);
        }
    }
}

fn old_reddit(html: &str, h: &Hint, out: &mut Sink) {
    let mut open: Vec<(String, Option<usize>)> = Vec::new();
    let mut docs: Vec<(Doc, bool)> = Vec::new();
    let mut grab: Option<(usize, usize, String, bool)> = None;
    let current = |open: &Vec<(String, Option<usize>)>| open.iter().rev().find_map(|(_, d)| *d);
    for ev in Html::new(html) {
        if let Some((i, depth, buf, title)) = grab.as_mut() {
            if matches!(&ev, Ev::Close(_)) && open.len() == *depth {
                let (t, links) = from_html(buf);
                let d = &mut docs[*i].0;
                if *title {
                    d.title = t.replace('\n', " ");
                } else if d.body.is_empty() {
                    d.body = t;
                    d.links.extend(links);
                }
                grab = None;
            } else {
                inner_html(&ev, buf);
            }
        }
        match ev {
            Ev::Open { name, attrs, empty } => {
                let get = |k: &str| attr(&attrs, k).unwrap_or("");
                let full = get("data-fullname");
                let mut mine = None;
                if has_class(&attrs, "thing") && (full.starts_with("t1_") || full.starts_with("t3_")) {
                    let post = full.starts_with("t3_");
                    let root = docs
                        .iter()
                        .find(|(d, _)| d.kind == "post")
                        .map(|(d, _)| (d.id.clone(), d.title.clone()))
                        .unwrap_or_default();
                    let ms = get("data-timestamp").parse::<i64>().unwrap_or(0) / 1000;
                    docs.push((
                        Doc {
                            id: format!("reddit:{full}"),
                            src: "reddit".into(),
                            kind: if post { "post" } else { "comment" }.into(),
                            community: format!("r/{}", get("data-subreddit")),
                            voice: voice(h.salt, "reddit", get("data-author")),
                            score: get("data-score").parse().unwrap_or(0),
                            replies: get("data-comments-count").parse().unwrap_or(0),
                            created: ms,
                            url: reddit_url(get("data-permalink")),
                            parent: if post {
                                String::new()
                            } else {
                                current(&open).map(|i| docs[i].0.id.clone()).unwrap_or(root.0.clone())
                            },
                            thread: if post { format!("reddit:{full}") } else { root.0 },
                            context: if post { String::new() } else { root.1 },
                            ..Doc::default()
                        },
                        bot(get("data-author")),
                    ));
                    mine = Some(docs.len() - 1);
                }
                if let Some(i) = current(&open) {
                    let d = &mut docs[i].0;
                    if d.kind == "comment" {
                        if name == "time" && d.created == 0 {
                            d.created = parse_date(get("datetime")).unwrap_or(0);
                        }
                        if has_class(&attrs, "score") && has_class(&attrs, "unvoted") && d.score == 0 {
                            d.score = get("title").parse().unwrap_or(0);
                        }
                    }
                    if grab.is_none() && !empty && !is_void(&name) {
                        if name == "a" && has_class(&attrs, "title") && d.kind == "post" && d.title.is_empty() {
                            grab = Some((i, open.len() + 1, String::new(), true));
                        } else if has_class(&attrs, "md") {
                            grab = Some((i, open.len() + 1, String::new(), false));
                        }
                    }
                }
                if !empty {
                    open.push((name, mine));
                }
            }
            Ev::Close(name) => {
                if let Some(p) = open.iter().rposition(|(o, _)| *o == name) {
                    open.truncate(p);
                }
            }
            Ev::Text(_) => {}
        }
    }
    for (d, is_bot) in docs {
        if !is_bot {
            out.add(d);
        }
    }
}

// ---------------------------------------------------------------- transcripts

fn stamp(x: &str) -> Option<f64> {
    let x = x.trim().replace(',', ".");
    let parts: Vec<&str> = x.split(':').collect();
    if !(2..=3).contains(&parts.len())
        || parts.iter().any(|p| p.is_empty() || !p.chars().all(|c| c.is_ascii_digit() || c == '.'))
    {
        return None;
    }
    let mut t = 0.0;
    for p in &parts {
        t = t * 60.0 + p.parse::<f64>().ok()?;
    }
    Some(t)
}

/// Read SRT, VTT, or text pasted from a video site's transcript panel, as (seconds, text) pairs.
pub fn cues(text: &str) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = Vec::new();
    let mut at: Option<f64> = None;
    let mut last = String::new();
    for line in text.lines() {
        let line = line.trim().trim_start_matches('\u{FEFF}');
        if line.is_empty()
            || line == "WEBVTT"
            || line.starts_with("NOTE")
            || line.starts_with("Kind:")
            || line.starts_with("Language:")
        {
            continue;
        }
        if let Some((a, _)) = line.split_once("-->") {
            at = stamp(a);
            continue;
        }
        if line.chars().all(|c| c.is_ascii_digit()) && line.len() < 6 {
            continue;
        }
        if let Some(t) = stamp(line) {
            at = Some(t);
            continue;
        }
        // "0:05 some words" and "[0:05] some words"
        let (head, tail) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let (t, body) = match stamp(head.trim_matches(['[', ']', '(', ')'])) {
            Some(t) if !tail.is_empty() => (Some(t), tail),
            _ => (None, line),
        };
        if t.is_some() {
            at = t;
        }
        // The panel reads durations aloud ("1 minute, 5 seconds") next to each stamp.
        let spoken = {
            let w: Vec<&str> = body.split([' ', ',']).filter(|x| !x.is_empty()).collect();
            w.len() >= 2
                && w.len().is_multiple_of(2)
                && w.chunks(2).all(|p| {
                    p[0].chars().all(|c| c.is_ascii_digit())
                        && matches!(p[1].trim_end_matches('s'), "second" | "minute" | "hour")
                })
        };
        if spoken {
            continue;
        }
        let Some(t) = at else { continue };
        let clean = {
            let mut o = String::new();
            let mut tag = false;
            for c in body.chars() {
                match c {
                    '<' => tag = true,
                    '>' if tag => tag = false,
                    _ if !tag => o.push(c),
                    _ => {}
                }
            }
            tidy(&unescape(&o))
        };
        if clean.is_empty() || clean == last {
            continue;
        }
        last = clean.clone();
        out.push((t, clean));
    }
    out
}

/// Join caption lines into readable passages of roughly `span` seconds.
pub fn passages(c: &[(f64, String)], span: f64) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = Vec::new();
    for (t, x) in c {
        match out.last_mut() {
            Some((t0, buf)) if t - *t0 < span || (t - *t0 < span * 1.6 && !buf.ends_with(['.', '?', '!'])) => {
                buf.push(' ');
                buf.push_str(x);
            }
            _ => out.push((*t, x.clone())),
        }
    }
    out
}

pub fn video_id(url: &str) -> Option<String> {
    let ok = |x: &str| x.len() == 11 && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    if ok(url.trim()) {
        return Some(url.trim().into());
    }
    let rest = url.trim().split("//").last()?;
    let (host, path) = rest.split_once('/')?;
    let host = host.trim_start_matches("www.").trim_start_matches("m.").trim_start_matches("music.");
    let head = |p: &str| p.split(['?', '&', '#', '/']).next().unwrap_or("").to_string();
    let id = match host {
        "youtu.be" => head(path),
        "youtube.com" | "youtube-nocookie.com" => {
            if let Some(q) = path.strip_prefix("watch") {
                q.trim_start_matches('?').split('&').find_map(|kv| kv.strip_prefix("v=")).map(head)?
            } else {
                let (k, r) = path.split_once('/')?;
                if matches!(k, "shorts" | "embed" | "live" | "v") {
                    head(r)
                } else {
                    return None;
                }
            }
        }
        _ => return None,
    };
    ok(&id).then_some(id)
}

pub fn transcript(text: &str, h: &Hint, out: &mut Sink) -> Result<(), String> {
    let c = cues(text);
    if c.is_empty() {
        return Err("No timestamps found. A transcript needs lines like \"0:05 text\", or an .srt or .vtt file.".into());
    }
    let vid = video_id(&h.url);
    let title = if !h.title.is_empty() {
        h.title.clone()
    } else if !h.name.is_empty() {
        h.name.rsplit_once('.').map_or(h.name.clone(), |(a, _)| a.into())
    } else {
        "Transcript".into()
    };
    let key = vid.clone().unwrap_or_else(|| format!("{:x}", fnv(0, &format!("{title}{}", c.len()))));
    let thread = format!("tr:{key}");
    let base = vid.as_ref().map(|v| format!("https://www.youtube.com/watch?v={v}")).unwrap_or_else(|| h.url.clone());
    out.label = "Transcript".into();
    for (t, x) in passages(&c, 45.0) {
        let sec = t as u64;
        out.add(Doc {
            id: format!("{thread}/{sec}"),
            src: "transcript".into(),
            kind: "transcript".into(),
            community: title.clone(),
            context: format!("{title}, {}", text::clock(t)),
            body: x,
            url: if vid.is_some() { format!("{base}&t={sec}s") } else { base.clone() },
            thread: thread.clone(),
            voice: voice(h.salt, "tr", &title),
            ..Doc::default()
        });
    }
    Ok(())
}

/// Plain text without timestamps: one item per paragraph.
pub fn paragraphs(t: &str, h: &Hint, out: &mut Sink) {
    let name = if h.title.is_empty() {
        if h.name.is_empty() {
            "Pasted text"
        } else {
            &h.name
        }
    } else {
        &h.title
    };
    out.label = "Plain text".into();
    for (i, p) in t.replace("\r\n", "\n").split("\n\n").enumerate() {
        let (body, links) = from_markdown(p);
        if body.chars().count() < 3 {
            continue;
        }
        out.add(Doc {
            id: format!("file:{:016x}", fnv(i as u64, &format!("{name}{body}"))),
            src: "file".into(),
            kind: "post".into(),
            community: name.into(),
            body,
            links,
            url: h.url.clone(),
            created: 0,
            ..Doc::default()
        });
    }
}

// ---------------------------------------------------------------- choosing an importer

pub fn sniff(bytes: &[u8], h: &Hint, out: &mut Sink) -> Result<(), String> {
    let raw = match bytes {
        [0xFF, 0xFE, r @ ..] => {
            String::from_utf16_lossy(&r.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())
        }
        [0xFE, 0xFF, r @ ..] => {
            String::from_utf16_lossy(&r.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>())
        }
        _ => String::from_utf8_lossy(bytes).into_owned(),
    };
    let t = raw.trim_start_matches('\u{FEFF}').trim();
    if t.is_empty() {
        return Err("That file is empty.".into());
    }
    let name = h.name.to_lowercase();
    if t.starts_with('{') || t.starts_with('[') {
        if let Ok(v) = serde_json::from_str::<Value>(t) {
            if let Some(ev) = v.get("events").and_then(Value::as_array) {
                // YouTube's own caption format, as saved by yt-dlp.
                let c: String = ev
                    .iter()
                    .filter_map(|e| {
                        let w: String = e.get("segs")?.as_array()?.iter().map(|x| s(x, "utf8")).collect();
                        Some(format!("{} {}\n", text::clock(n(e, "tStartMs") as f64 / 1000.0), w.replace('\n', " ")))
                    })
                    .collect();
                return transcript(&c, h, out);
            }
            json(&v, h, out);
            if out.docs.is_empty() && out.lookup.is_empty() && out.deleted + out.empty == 0 {
                return Err("That JSON file has no posts, comments or text fields Overheard recognises.".into());
            }
            return Ok(());
        }
        let (mut good, mut bad) = (0, 0);
        for line in t.lines().filter(|l| !l.trim().is_empty()) {
            match serde_json::from_str::<Value>(line) {
                Ok(v) => {
                    good += 1;
                    json(&v, h, out);
                }
                Err(_) => bad += 1,
            }
        }
        if good > 0 && good >= bad {
            return Ok(());
        }
        return Err("That file starts like JSON but is cut off or damaged. Try downloading it again.".into());
    }
    if t.starts_with('<') || name.ends_with(".html") || name.ends_with(".htm") || name.ends_with(".mhtml") {
        if name.ends_with(".mhtml") {
            return Err("Single-file .mhtml pages aren't supported. Save the page as \"Webpage, Complete\" or \"HTML only\" instead.".into());
        }
        return reddit_page(t, h, out);
    }
    if name.ends_with(".csv") || name.ends_with(".tsv") {
        return csv(t, h, out);
    }
    if t.starts_with("WEBVTT") || t.contains("-->") || name.ends_with(".srt") || name.ends_with(".vtt") {
        return transcript(t, h, out);
    }
    let stamped = t
        .lines()
        .filter(|l| {
            let w = l.split_whitespace().next().unwrap_or("").trim_matches(['[', ']', '(', ')']);
            stamp(w).is_some()
        })
        .count();
    if stamped >= 3 && stamped * 6 >= t.lines().filter(|l| !l.trim().is_empty()).count() {
        return transcript(t, h, out);
    }
    paragraphs(t, h, out);
    if out.docs.is_empty() {
        return Err("There was no readable text in that.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(t: &str, h: Hint) -> Sink {
        let mut o = Sink::default();
        sniff(t.as_bytes(), &h, &mut o).unwrap();
        o
    }
    fn named(n: &str) -> Hint {
        Hint { name: n.into(), salt: Some(std::process::id().into()), now: 1_700_000_000, ..Hint::default() }
    }

    #[test]
    fn bluesky_posts_and_conversations() {
        let post = |key: &str, reply: &str, text: &str, extra: &str| {
            format!(
                r#"{{"uri":"at://did:plc:a/app.bsky.feed.post/{key}","author":{{"did":"did:plc:a","handle":"ann.example"{extra}}},"record":{{"text":"{text}","createdAt":"2023-11-01T10:00:00.000Z"{reply}}},"replyCount":1,"likeCount":4}}"#
            )
        };
        let under = |p: &str| {
            format!(
                r#","reply":{{"root":{{"uri":"at://did:plc:a/app.bsky.feed.post/one"}},"parent":{{"uri":"at://did:plc:a/app.bsky.feed.post/{p}"}}}}"#
            )
        };
        let o = run(
            &format!(r#"{{"posts":[{}],"cursor":"1"}}"#, post("one", "", "Paid by Handshake AI", "")),
            named("r.json"),
        );
        assert_eq!((o.docs.len(), o.docs[0].kind.as_str(), o.docs[0].score), (1, "post", 4));
        assert_eq!(o.docs[0].url, "https://bsky.app/profile/did:plc:a/post/one");
        assert!(!serde_json::to_string(&o.docs).unwrap().contains("ann.example"));
        let t = format!(
            r#"{{"thread":{{"$type":"x","post":{},"replies":[{{"post":{},"replies":[{{"post":{},"replies":[]}}]}}]}}}}"#,
            post("one", "", "Hi", ""),
            post("two", &under("one"), "First", ""),
            post("three", &under("two"), "Second", "")
        );
        let o = run(&t, named("r.json"));
        assert_eq!(
            o.docs.iter().map(|d| d.parent.as_str()).collect::<Vec<_>>(),
            ["", "bsky:did:plc:a/one", "bsky:did:plc:a/two"]
        );
        assert!(o.docs.iter().all(|d| d.thread == "bsky:did:plc:a/one"));
        // Someone who asked not to be shown to people without an account.
        let hidden = post("one", "", "Private-ish", r#","labels":[{"val":"!no-unauthenticated"}]"#);
        assert_eq!(run(&format!(r#"{{"posts":[{hidden}]}}"#), named("r.json")).docs.len(), 0);
    }

    #[test]
    fn app_reviews_sit_under_their_app() {
        let j = r#"{"appstore":{"id":7,"name":"Handshake","url":"https://apps.apple.com/us/app/id7"},"entries":[
          {"author":{"name":{"label":"dolli"}},"updated":{"label":"2023-10-22T19:29:29-07:00"},"im:rating":{"label":"1"},"id":{"label":"9"},"title":{"label":"Fake Job Ads"},"content":{"label":"Half of these are scams","attributes":{"type":"text"}},"im:voteSum":{"label":"3"}},
          {"author":{"name":{"label":"sam"}},"updated":{"label":"2023-10-20T19:29:29-07:00"},"im:rating":{"label":"4"},"id":{"label":"8"},"title":{"label":"Good!"},"content":{"label":"Got an internship"}},
          {"im:name":{"label":"Handshake"}}]}"#;
        let o = run(j, named("r.json"));
        assert_eq!(o.docs.len(), 3);
        assert_eq!(o.docs[0].title, "Handshake");
        assert_eq!(o.docs[0].body, "2 recent reviews, 2.5 out of 5 on average.");
        assert_eq!(o.docs[1].body, "Fake Job Ads.\nHalf of these are scams");
        assert_eq!(o.docs[2].body, "Good!\nGot an internship");
        assert_eq!((o.docs[1].stars, o.docs[1].score, o.docs[1].parent.as_str()), (1, 3, "app:7"));
        assert!(o.docs[0].created == o.docs[1].created && o.docs[1].created > o.docs[2].created);
    }

    #[test]
    fn reddit_thread_json_keeps_nesting_and_drops_deleted() {
        let j = r#"[{"kind":"Listing","data":{"children":[{"kind":"t3","data":{"id":"p1","title":"Sync &amp; pricing","selftext":"Is it *worth* it?","subreddit":"Notes","score":42,"num_comments":3,"created_utc":1714564800.0,"author":"ann","permalink":"/r/Notes/comments/p1/x/","url":"https://www.reddit.com/r/Notes/comments/p1/x/"}}]}},
          {"kind":"Listing","data":{"children":[{"kind":"t1","data":{"id":"c1","body":"No.","link_id":"t3_p1","parent_id":"t3_p1","score":-2,"created_utc":1714564900,"author":"bob","replies":{"kind":"Listing","data":{"children":[{"kind":"t1","data":{"id":"c2","body":"Great reply","link_id":"t3_p1","parent_id":"t1_c1","score":90,"created_utc":1714565000,"author":"cy","replies":""}},{"kind":"more","data":{"id":"zz","children":["q"]}}]}}}},
          {"kind":"t1","data":{"id":"c3","body":"[deleted]","link_id":"t3_p1","author":"[deleted]","created_utc":1}},{"kind":"t1","data":{"id":"c4","body":"I am a bot","link_id":"t3_p1","author":"AutoModerator","created_utc":1}}]}}]"#;
        let o = run(j, named("t.json"));
        assert_eq!(
            o.docs.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(),
            ["reddit:t3_p1", "reddit:t1_c1", "reddit:t1_c2"]
        );
        assert_eq!(o.docs[0].title, "Sync & pricing");
        assert_eq!(o.docs[0].body, "Is it worth it?");
        assert_eq!(o.docs[2].parent, "reddit:t1_c1");
        assert_eq!(o.docs[2].score, 90);
        assert_eq!(o.deleted, 1);
        assert!(o.docs[0].voice != 0 && o.docs[0].voice != o.docs[1].voice);
    }

    #[test]
    fn arctic_jsonl_respects_later_deletion() {
        let j = "{\"id\":\"a\",\"title\":\"One\",\"selftext\":\"x\",\"subreddit\":\"s\",\"created_utc\":1714564800,\"score\":1}\n{\"id\":\"b\",\"title\":\"Two\",\"selftext\":\"x\",\"subreddit\":\"s\",\"created_utc\":1714564800,\"_meta\":{\"was_deleted_later\":true}}\n";
        let o = run(j, named("s.jsonl"));
        assert_eq!((o.docs.len(), o.deleted), (1, 1));
    }

    #[test]
    fn new_reddit_page_reads_own_text_not_replies() {
        let p = r##"<html><body><shreddit-post id="t3_abc" post-title="Best notes app?" author="ann" subreddit-prefixed-name="r/Notes" score="120" comment-count="2" created-timestamp="2024-05-01T12:00:00.000000+0000" permalink="/r/Notes/comments/abc/best/" content-href="https://www.reddit.com/r/Notes/comments/abc/best/"><template shadowrootmode="open"><div>chrome</div></template><h1 slot="title">Best notes app?</h1><div slot="text-body"><div class="md"><div id="t3_abc-post-rtjson-content"><p>Need something <a href="https://x.org/a?b=1&amp;c=2">simple</a>.</p></div></div></div></shreddit-post>
        <shreddit-comment author="bob" thingid="t1_c1" depth="0" score="15" postid="t3_abc" created="2024-05-01T13:00:00+0000" permalink="/r/Notes/comments/abc/comment/c1/"><div slot="commentMeta">bob</div><div id="t1_c1-comment-rtjson-content" slot="comment"><div><p>Logseq,</p><p>no contest.</p></div></div><shreddit-comment-action-row score="15"></shreddit-comment-action-row>
          <shreddit-comment author="cy" thingid="t1_c2" parentid="t1_c1" depth="1" score="7" permalink="/r/Notes/comments/abc/comment/c2/"><div slot="comment"><p>Disagree.</p></div></shreddit-comment></shreddit-comment></body></html>"##;
        let o = run(p, named("page.html"));
        assert_eq!(o.docs.len(), 3);
        assert_eq!(o.docs[0].body, "Need something simple.");
        assert_eq!(o.docs[0].links, ["https://x.org/a?b=1&c=2"]);
        assert_eq!(o.docs[1].body, "Logseq,\n\nno contest.");
        assert_eq!(o.docs[2].body, "Disagree.");
        assert_eq!(o.docs[2].parent, "reddit:t1_c1");
        assert_eq!(o.docs[1].thread, "reddit:t3_abc");
        assert_eq!(o.docs[1].created, 1714568400);
    }

    #[test]
    fn old_reddit_page_is_read() {
        let p = r#"<html><div class="thing link" data-fullname="t3_abc" data-author="ann" data-subreddit="Notes" data-score="9" data-timestamp="1714564800000" data-permalink="/r/Notes/comments/abc/x/"><p class="title"><a class="title may-blank" href="/r/Notes">Which app?</a></p><div class="usertext-body"><div class="md"><p>Tell me</p></div></div></div>
        <div class="commentarea"><div class="thing comment" data-fullname="t1_c1" data-author="bob" data-subreddit="Notes" data-permalink="/r/Notes/comments/abc/x/c1/"><div class="entry"><span class="score unvoted" title="33">33 points</span><time datetime="2024-05-01T13:00:00+00:00">x</time><div class="usertext-body"><div class="md"><p>Try <a href="https://joplinapp.org">Joplin</a></p></div></div></div>
          <div class="child"><div class="thing comment" data-fullname="t1_c2" data-author="cy" data-subreddit="Notes"><div class="entry"><div class="md"><p>Second</p></div></div></div></div></div></div></html>"#;
        let o = run(p, named("old.html"));
        assert_eq!(o.docs.len(), 3);
        assert_eq!((o.docs[0].title.as_str(), o.docs[0].body.as_str()), ("Which app?", "Tell me"));
        assert_eq!((o.docs[1].score, o.docs[1].created), (33, 1714568400));
        assert_eq!(o.docs[1].links, ["https://joplinapp.org"]);
        assert_eq!(o.docs[2].parent, "reddit:t1_c1");
    }

    #[test]
    fn reddit_export_csv() {
        let o = run(
            "id,permalink\nabc,https://www.reddit.com/r/a/comments/abc/\nt3_def,https://x\n",
            named("saved_posts.csv"),
        );
        assert_eq!(o.lookup, ["t3_abc", "t3_def"]);
        let o = run("id,permalink,date,ip,subreddit,gildings,link,parent,body,media\nc9,https://www.reddit.com/r/a/comments/zz/t/c9/,2024-05-01 12:00:00 UTC,1.2.3.4,a,0,https://www.reddit.com/r/a/comments/zz/t/,,\"Hello, \"\"you\"\"\nline two\",\n", named("comments.csv"));
        assert_eq!(o.docs[0].body, "Hello, \"you\"\nline two");
        assert_eq!(o.docs[0].thread, "reddit:t3_zz");
        assert_eq!(o.docs[0].created, 1714564800);
        assert!(!serde_json::to_string(&o.docs).unwrap().contains("1.2.3.4"));
    }

    #[test]
    fn other_sites() {
        let hn = r#"{"hits":[{"objectID":"11","_tags":["comment"],"author":"pg","comment_text":"It&#x27;s <i>fine</i>","story_id":10,"parent_id":10,"story_title":"Show HN","created_at_i":1714564800,"points":null}]}"#;
        let o = run(hn, named(""));
        assert_eq!((o.docs[0].body.as_str(), o.docs[0].thread.as_str()), ("It's fine", "hn:10"));
        let tree = r#"{"id":10,"created_at_i":1,"type":"story","title":"T","author":"a","points":5,"children":[{"id":11,"created_at_i":1714564800,"type":"comment","text":"hey","author":"b","story_id":10,"parent_id":10,"children":[]}]}"#;
        assert_eq!(run(tree, named("")).docs.len(), 2);
        let se = r#"{"items":[{"question_id":5,"title":"How &quot;x&quot;?","body":"<p>b</p>","score":3,"answer_count":1,"creation_date":1714564800,"link":"https://superuser.com/questions/5/how","owner":{"display_name":"z"}}],"quota_remaining":1}"#;
        let o = run(se, named(""));
        assert_eq!((o.docs[0].title.as_str(), o.docs[0].community.as_str()), ("How \"x\"?", "superuser.com"));
        let mut h = named("");
        h.site = "superuser".into();
        let o = run(
            r#"{"items":[{"answer_id":6,"question_id":5,"body":"<p>do y</p>","score":9,"creation_date":1714564800}]}"#,
            h,
        );
        assert_eq!(
            (o.docs[0].parent.as_str(), o.docs[0].url.as_str()),
            ("se:superuser.com/q5", "https://superuser.com/a/6")
        );
        let gh = r#"{"items":[{"html_url":"https://github.com/a/b/issues/3","number":3,"title":"Crash","body":"<!-- template -->It crashes","user":{"login":"u"},"comments":2,"created_at":"2024-05-01T12:00:00Z","reactions":{"+1":4}}]}"#;
        let o = run(gh, named(""));
        assert_eq!((o.docs[0].body.as_str(), o.docs[0].score, o.docs[0].community.as_str()), ("It crashes", 4, "a/b"));
        let lm = r#"{"posts":[{"post":{"id":1,"name":"Hello","body":"**b**","published":"2024-05-01T12:00:00.1Z","ap_id":"https://lemmy.world/post/1"},"creator":{"name":"q","actor_id":"https://lemmy.world/u/q"},"community":{"name":"tech","actor_id":"https://lemmy.world/c/tech"},"counts":{"score":8,"comments":2}}],"comments":[]}"#;
        let o = run(lm, named(""));
        assert_eq!((o.docs[0].community.as_str(), o.docs[0].body.as_str()), ("tech@lemmy.world", "b"));
        let yt = r#"{"items":[{"kind":"youtube#commentThread","id":"T","snippet":{"videoId":"dQw4w9WgXcQ","totalReplyCount":1,"topLevelComment":{"kind":"youtube#comment","id":"T","snippet":{"videoId":"dQw4w9WgXcQ","textOriginal":"a < b & c","likeCount":4,"publishedAt":"2024-05-01T12:00:00Z","authorDisplayName":"@x"}}}}]}"#;
        let o = run(yt, named(""));
        assert_eq!((o.docs[0].body.as_str(), o.docs[0].expires), ("a < b & c", 1_700_000_000 + 30 * 86400));
        assert!(!o.docs[0].countable());
        let reply = r#"{"comments":[{"comment":{"id":34,"content":"nested","path":"0.12.34","ap_id":"https://lemmy.world/comment/34"},"post":{"id":1,"name":"Hello","ap_id":"https://lemmy.world/post/1"},"counts":{"score":1}},{"comment":{"id":12,"content":"top","path":"0.12","ap_id":"https://lemmy.world/comment/12"},"post":{"id":1,"name":"Hello","ap_id":"https://lemmy.world/post/1"},"counts":{"score":1}}]}"#;
        let o = run(reply, named(""));
        assert_eq!(
            (o.docs[0].parent.as_str(), o.docs[1].parent.as_str()),
            ("lemmy:lemmy.world/c12", "lemmy:lemmy.world/p1")
        );
        let dc = r#"{"id":7,"title":"Topic","slug":"topic","post_stream":{"posts":[{"post_number":1,"cooked":"<p>first</p>","username":"a","created_at":"2024-05-01T12:00:00Z"},{"post_number":2,"cooked":"<p>second</p>","username":"b","created_at":"2024-05-01T12:00:00Z","reply_to_post_number":null}]}}"#;
        assert_eq!(run(dc, named("7.json")).docs.len(), 2);
    }

    #[test]
    fn transcripts() {
        assert_eq!(cues("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello <c>there</c>\n\n00:00:03.000 --> 00:00:05.000\nHello there\nfriend"), [(1.0, "Hello there".into()), (3.0, "friend".into())]);
        assert_eq!(
            cues("0:00\nwelcome back\n0:05\n5 seconds\ntoday we look at sync"),
            [(0.0, "welcome back".into()), (5.0, "today we look at sync".into())]
        );
        assert_eq!(cues("1\n00:01:01,500 --> 00:01:03,000\nSRT line"), [(61.5, "SRT line".into())]);
        let mut h = named("");
        h.url = "https://youtu.be/dQw4w9WgXcQ?si=x".into();
        h.title = "Demo".into();
        let o = run("0:00 one\n0:20 two\n2:00 three", h);
        assert_eq!(o.docs.len(), 2);
        assert_eq!(o.docs[1].url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=120s");
    }

    #[test]
    fn video_ids() {
        for u in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1",
            "https://youtu.be/dQw4w9WgXcQ?si=1",
            "https://youtube.com/shorts/dQw4w9WgXcQ/",
            "https://m.youtube.com/watch?app=x&v=dQw4w9WgXcQ",
            "https://www.youtube.com/live/dQw4w9WgXcQ?feature=share",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "dQw4w9WgXcQ",
        ] {
            assert_eq!(video_id(u).as_deref(), Some("dQw4w9WgXcQ"), "{u}");
        }
        assert_eq!(video_id("https://vimeo.com/123"), None);
        assert_eq!(video_id("https://www.youtube.com/@channel"), None);
    }

    #[test]
    fn plain_files_and_errors() {
        let o = run("name,Review,stars\nann,\"Love it, truly\",5\nbob,Crashes daily,1\n", named("reviews.csv"));
        assert_eq!((o.docs.len(), o.docs[1].score), (2, 1));
        let o = run(
            "q1,q2\n1,This is a long free text answer to a survey\n2,Another long free text answer goes here\n",
            named("survey.csv"),
        );
        assert_eq!(o.docs.len(), 2);
        let mut k = Sink::default();
        assert!(sniff(b"<html>hi</html>", &named("x.html"), &mut k).is_err());
        assert!(sniff(b"{\"a\":", &named("x.json"), &mut k).is_err());
        assert!(sniff(b"  ", &named("x.txt"), &mut k).is_err());
        assert!(sniff(b"{\"a\":1}", &named("x.json"), &mut k).is_err());
    }

    #[test]
    fn exports_come_back_in() {
        let d = Doc {
            id: "hn:1".into(),
            src: "hackernews".into(),
            kind: "post".into(),
            title: "T".into(),
            thread: "hn:1".into(),
            ..Doc::default()
        };
        let o = run(&serde_json::to_string(&d).unwrap(), named("export.jsonl"));
        assert_eq!(o.docs, [d]);
    }
}
