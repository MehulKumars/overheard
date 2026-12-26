//! Damages every kind of file Overheard opens, thousands of ways, and checks that nothing crashes.
//! The damage is the same on every run, so a failure can be repeated. `ROUNDS=200000 cargo test --release` digs deeper.
use overheard_engine::{engine::Engine, zip};
use serde_json::json;
use std::panic::{catch_unwind, AssertUnwindSafe};

const SAMPLES: [(&str, &str); 16] = [
    ("reddit.json", r#"[{"kind":"Listing","data":{"children":[{"kind":"t3","data":{"id":"p1","title":"Sync &amp; pricing","selftext":"Is it *worth* it? [x](https://x.org) `code`","subreddit":"Notes","score":42,"num_comments":3,"created_utc":1714564800.0,"author":"ann","permalink":"/r/Notes/comments/p1/x/","url":"https://example.com/a"}}]}},{"kind":"Listing","data":{"children":[{"kind":"t1","data":{"id":"c1","body":"No.","link_id":"t3_p1","parent_id":"t3_p1","score":-2,"created_utc":1714564900,"author":"bob","replies":{"kind":"Listing","data":{"children":[{"kind":"t1","data":{"id":"c2","body":"I wish it had an offline mode","link_id":"t3_p1","parent_id":"t1_c1","score":90,"created_utc":1714565000,"author":"cy","replies":""}}]}}}}]}}]"#),
    ("new.html", r##"<html><body><shreddit-post id="t3_abc" post-title="Best notes app?" author="ann" subreddit-prefixed-name="r/Notes" score="120" comment-count="2" created-timestamp="2024-05-01T12:00:00.000000+0000" permalink="/r/Notes/comments/abc/best/" content-href="https://www.reddit.com/r/Notes/comments/abc/best/"><h1 slot="title">Best notes app?</h1><div slot="text-body"><div class="md"><p>Need <a href="https://x.org/a?b=1&amp;c=2">simple</a> &#x27;x&#39; &bogus; &#xFFFFFFFF;</p></div></div></shreddit-post><shreddit-comment author="bob" thingid="t1_c1" depth="0" score="15" postid="t3_abc" created="2024-05-01T13:00:00+0000" permalink="/r/Notes/comments/abc/comment/c1/"><div slot="comment"><p>Logseq,</p></div></shreddit-comment></body></html>"##),
    ("old.html", r#"<html><div class="thing link" data-fullname="t3_abc" data-author="ann" data-subreddit="Notes" data-score="9" data-timestamp="1714564800000" data-permalink="/r/Notes/comments/abc/x/"><a class="title may-blank" href="/r/Notes">Which app?</a><div class="usertext-body"><div class="md"><p>Tell me</p></div></div></div><div class="commentarea"><div class="thing comment" data-fullname="t1_c1" data-author="bob" data-permalink="/r/Notes/comments/abc/x/c1/"><div class="entry"><span class="score unvoted" title="33">33 points</span><time datetime="2024-05-01T13:00:00+00:00">x</time><div class="md"><p>Try Joplin</p></div></div></div></div></html>"#),
    ("bluesky.json", r#"{"posts":[{"uri":"at://did:plc:a/app.bsky.feed.post/one","author":{"did":"did:plc:a","handle":"ann.example"},"record":{"text":"Paid by Notes at last","createdAt":"2023-11-01T10:00:00.000Z","reply":{"root":{"uri":"at://did:plc:a/app.bsky.feed.post/zero"},"parent":{"uri":"at://did:plc:a/app.bsky.feed.post/zero"}}},"replyCount":1,"likeCount":4}]}"#),
    ("reviews.json", r#"{"appstore":{"id":7,"name":"Notes","url":"https://apps.apple.com/us/app/id7"},"entries":[{"author":{"name":{"label":"d"}},"updated":{"label":"2023-10-22T19:29:29-07:00"},"im:rating":{"label":"1"},"id":{"label":"9"},"title":{"label":"Broken"},"content":{"label":"It keeps crashing"},"im:voteSum":{"label":"3"}}]}"#),
    ("hn.json", r#"{"id":10,"created_at_i":1,"type":"story","title":"T","author":"a","points":5,"children":[{"id":11,"created_at_i":1714564800,"type":"comment","text":"<p>hey<pre><code>x</code></pre>","author":"b","story_id":10,"parent_id":10,"children":[]}]}"#),
    ("se.json", r#"{"items":[{"question_id":5,"title":"How &quot;x&quot;?","body":"<p>b</p>","score":3,"answer_count":1,"creation_date":1714564800,"link":"https://superuser.com/questions/5/how","owner":{"display_name":"z"}}]}"#),
    ("gh.json", r#"{"items":[{"html_url":"https://github.com/a/b/issues/3","number":3,"title":"Crash","body":"<!-- t -->It crashes","user":{"login":"u"},"comments":2,"created_at":"2024-05-01T12:00:00Z","reactions":{"+1":4}}]}"#),
    ("lemmy.json", r#"{"comments":[{"comment":{"id":34,"content":"nested","path":"0.12.34","ap_id":"https://lemmy.world/comment/34"},"post":{"id":1,"name":"Hello","ap_id":"https://lemmy.world/post/1"},"creator":{"name":"q","actor_id":"https://lemmy.world/u/q"},"community":{"name":"tech","actor_id":"https://lemmy.world/c/tech"},"counts":{"score":1}}]}"#),
    ("youtube.json", r#"{"items":[{"kind":"youtube#commentThread","id":"T","snippet":{"videoId":"dQw4w9WgXcQ","totalReplyCount":1,"topLevelComment":{"kind":"youtube#comment","id":"T","snippet":{"videoId":"dQw4w9WgXcQ","textOriginal":"a < b & c","likeCount":4,"publishedAt":"2024-05-01T12:00:00Z","authorDisplayName":"@x"}}}}]}"#),
    ("comments.csv", "id,permalink,date,ip,subreddit,gildings,link,parent,body,media\nc9,https://www.reddit.com/r/a/comments/zz/t/c9/,2024-05-01 12:00:00 UTC,1.2.3.4,a,0,https://www.reddit.com/r/a/comments/zz/t/,,\"Hello, \"\"you\"\"\nline two\",\n"),
    ("answers.csv", "name,Review,stars\nann,\"Love it, truly\",5\nbob,Crashes daily,1\n"),
    ("talk.vtt", "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello <c>there</c>\n\n00:00:03.000 --> 00:00:05.000\nfriend é 🎉\n"),
    ("talk.srt", "1\n00:01:01,500 --> 00:01:03,000\nSRT line\n\n2\n99:59:59,999 --> 100:00:00,000\nlast\n"),
    ("talk.txt", "0:00 one\n0:20 two\n2:00 three\n[1:02:03] four\n"),
    ("posts.jsonl", "{\"id\":\"a\",\"title\":\"One\",\"selftext\":\"I hate that it's so slow\",\"subreddit\":\"s\",\"created_utc\":1714564800,\"score\":1}\n{\"id\":\"b\",\"title\":\"Two\",\"selftext\":\"x\",\"subreddit\":\"s\",\"created_utc\":\"1714564800\",\"_meta\":{\"was_deleted_later\":true}}\n"),
];

/// Pieces that tend to break parsers.
const NASTY: [&[u8]; 22] = [
    b"\0",
    b"\xff\xfe",
    b"\xc3",
    b"\xf0\x9f",
    "\u{202E}".as_bytes(),
    "\u{E0041}".as_bytes(),
    "İß".as_bytes(),
    "👩‍👩‍👧".as_bytes(),
    b"&#x110000;",
    b"&#;",
    b"99999999999999999999",
    b"-9223372036854775808",
    b"1e999",
    b"\"",
    b"<",
    b"</",
    b"-->",
    b"<!--",
    b"{",
    b"]",
    b"\n\n",
    b"9999-99-99T99:99:99Z",
];

/// A small repeatable source of numbers.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
}

fn damage(d: &mut Dice, b: &mut Vec<u8>) {
    for _ in 0..=d.roll(4) {
        let at = d.roll(b.len() + 1);
        let end = (at + 1 + d.roll(24)).min(b.len());
        match d.roll(6) {
            0 if at < b.len() => b[at] ^= 1 << d.roll(8),
            1 => b.truncate(at),
            2 if at < end => drop(b.drain(at..end)),
            3 if at < end => {
                let piece = b[at..end].to_vec();
                let to = d.roll(b.len() + 1);
                b.splice(to..to, piece);
            }
            _ => drop(b.splice(at..at, NASTY[d.roll(NASTY.len())].iter().copied())),
        }
    }
}

/// Open the file, then use everything the app would use on it.
fn open(name: &str, bytes: &[u8]) {
    let mut e = Engine::new();
    let now = 1_750_000_000;
    let _ = e.call(&json!({"op": "reset", "salt": "s"}), &[]);
    let read = e.call(&json!({"op": "ingest", "name": name, "batch": 1, "now": now}), bytes);
    if name.ends_with(".jsonl") {
        let _ = e.stream(&json!({"name": name, "batch": 2, "now": now, "sieve": {"words": ["one"]}}), bytes);
    }
    if read.is_err() {
        return;
    }
    for r in [
        json!({"op": "overview"}),
        json!({"op": "rows", "q": "notes OR slow -x after:90d", "limit": 20}),
        json!({"op": "search", "q": "\"it\" pre* score:>1", "limit": 20}),
        json!({"op": "thread", "id": "reddit:t3_abc"}),
        json!({"op": "themes", "limit": 10}),
        json!({"op": "links", "limit": 10}),
        json!({"op": "dossier", "options": {"title": "T"}}),
        json!({"op": "export", "format": "csv", "scrub": true}),
        json!({"op": "export", "format": "md"}),
        json!({"op": "dump", "batch": 1}),
    ] {
        let _ = e.call(
            &json!({"now": now, "about": "notes"}).as_object().unwrap().iter().fold(r, |mut r, (k, v)| {
                r[k] = v.clone();
                r
            }),
            &[],
        );
    }
}

fn attack(files: &[(String, Vec<u8>)], rounds: usize) {
    let mut d = Dice(0x9E37_79B9_7F4A_7C15);
    for i in 0..rounds {
        let (name, good) = &files[i % files.len()];
        let mut bytes = good.clone();
        damage(&mut d, &mut bytes);
        if catch_unwind(AssertUnwindSafe(|| open(name, &bytes))).is_err() {
            panic!("round {i} crashed on {name}:\n{}", String::from_utf8_lossy(&bytes));
        }
    }
}

fn rounds(usual: usize) -> usize {
    std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(usual)
}

#[test]
fn damaged_text_files_never_crash() {
    for (name, text) in SAMPLES {
        open(name, text.as_bytes());
    }
    attack(&SAMPLES.map(|(n, t)| (n.to_string(), t.as_bytes().to_vec())), rounds(2_000));
}

#[test]
fn damaged_archives_never_crash() {
    let packed = zip::write(&SAMPLES.iter().map(|(n, t)| (n.to_string(), t.as_bytes())).collect::<Vec<_>>());
    let mut gz = vec![0x1F, 0x8B, 8, 0, 0, 0, 0, 0, 0, 0];
    gz.extend(miniz_oxide::deflate::compress_to_vec(SAMPLES[15].1.as_bytes(), 6));
    let zst = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/dump.zst")).unwrap();
    open("all.zip", &packed);
    open("posts.jsonl.gz", &gz);
    open("dump.zst", &zst);
    attack(&[("all.zip".into(), packed), ("posts.jsonl.gz".into(), gz), ("dump.zst".into(), zst)], rounds(1_000));
}

#[test]
fn very_deep_nesting_never_crashes() {
    let n = 200_000;
    open("deep.json", format!("{}{}", "[".repeat(n), "]".repeat(n)).as_bytes());
    open(
        "deep.html",
        format!(
            "<html><shreddit-post id=\"t3_a\" post-title=\"x\"><div slot=\"text-body\">{}x</div></shreddit-post>",
            "<div><p>".repeat(n)
        )
        .as_bytes(),
    );
    open(
        "deep.html",
        format!(
            "<html>{}",
            "<shreddit-comment thingid=\"t1_c\" depth=\"1\"><div slot=\"comment\">x</div>".repeat(20_000)
        )
        .as_bytes(),
    );
    open("quotes.txt", format!("0:00 {}\n0:01 b\n0:02 c", "> ".repeat(n)).as_bytes());
    // A reply that answers itself, and two that answer each other.
    let j = r#"{"id":"a","body":"x","link_id":"t3_p","parent_id":"t1_a","created_utc":1}
{"id":"b","body":"x","link_id":"t3_p","parent_id":"t1_c","created_utc":1}
{"id":"c","body":"x","link_id":"t3_p","parent_id":"t1_b","created_utc":1}"#;
    let mut e = Engine::new();
    let _ = e.call(&json!({"op": "ingest", "name": "loop.jsonl", "batch": 1}), j.as_bytes());
    for id in ["reddit:t3_p", "reddit:t1_a", "reddit:t1_b"] {
        let _ = e.call(&json!({"op": "thread", "id": id}), &[]);
    }
    let _ = e.call(&json!({"op": "dossier", "options": {}}), &[]);
}

#[test]
fn an_archive_that_claims_an_enormous_file_is_refused() {
    let mut z = zip::write(&[("a.txt".into(), b"hello")]);
    // The listing at the end of the archive says how big each file will be once unpacked.
    let at = z.windows(4).rposition(|w| w == [0x50, 0x4B, 1, 2]).unwrap();
    z[at + 24..at + 28].copy_from_slice(&u32::MAX.to_le_bytes());
    let said = zip::read(&z, |_| true).unwrap_err();
    assert!(said.contains("too large"), "{said}");
}
