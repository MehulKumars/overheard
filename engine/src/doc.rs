//! One post, comment, answer or transcript passage, whatever site it came from.

use serde::{Deserialize, Serialize};

fn zero<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Doc {
    /// Site-qualified id, e.g. "reddit:t3_abc123".
    pub id: String,
    /// reddit, hackernews, bluesky, appstore, stackexchange, lemmy, github, youtube, discourse, transcript or file.
    pub src: String,
    /// post, comment, answer or transcript.
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub community: String,
    /// A salted hash standing in for the username, which is never stored. 0 means unknown.
    #[serde(default, skip_serializing_if = "zero")]
    pub voice: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub body: String,
    #[serde(default, skip_serializing_if = "zero")]
    pub score: i64,
    #[serde(default, skip_serializing_if = "zero")]
    pub replies: u32,
    /// One to five, for app reviews. 0 means this isn't a review.
    #[serde(default, skip_serializing_if = "zero")]
    pub stars: u8,
    #[serde(default, skip_serializing_if = "zero")]
    pub created: i64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub parent: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub thread: String,
    /// Title of the thread a comment belongs to, when the source told us.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub context: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<String>,
    /// When this item must be deleted or refreshed (YouTube's 30-day rule). 0 means never.
    #[serde(default, skip_serializing_if = "zero")]
    pub expires: i64,
}

impl Doc {
    /// YouTube's developer policies forbid deriving metrics from API data,
    /// so those items can be read and quoted but are left out of every count.
    pub fn countable(&self) -> bool {
        self.src != "youtube"
    }

    pub fn heading(&self) -> &str {
        if self.title.is_empty() {
            &self.context
        } else {
            &self.title
        }
    }
}

pub fn fnv(seed: u64, s: &str) -> u64 {
    let mut h = 0xcbf29ce484222325u64 ^ seed.wrapping_mul(0x9E3779B97F4A7C15);
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^= h >> 32;
    h = h.wrapping_mul(0xd6e8feb86659fd93);
    h ^ (h >> 32)
}
