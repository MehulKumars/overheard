# How it was built

The choices behind Overheard, why they were made, and what didn't work. For how the pieces fit together, see [architecture](architecture.md).

## The short version

Overheard began as a few Python scripts for collecting Reddit threads and turning videos into notes. In December 2026 it became a website, then an app inside Reddit, then a tool for AI assistants. The scripts are still here, in [`cli/`](../cli).

| Date | What was added |
| --- | --- |
| 24 December 2026 | The website, with its engine in Rust. It was redesigned the same day around one search box, and gained name matching, Bluesky and App Store reviews. |
| 25 December | The version that runs inside Reddit |
| 27 December | The MCP server for AI assistants, and these documents |

The [changelog](../CHANGELOG.md) has the details.

## The choices

### No server

The website is plain files. Your browser asks each service directly, does all the work and keeps the results.

- **It costs nothing to run,** so it needs no subscription and no ads. The best-known tool of this kind, GummySearch, [closed because of what Reddit's data costs](landscape.md).
- **There's nothing to leak.** Nobody's searches are stored in one place.
- **The price:** it can't watch for new posts while it's closed, and it can only use services that allow requests from a browser.

### The engine is Rust, compiled to WebAssembly

Loading fifty thousand posts, indexing them and searching as you type is heavy work for a web page. In our test it takes about two and a half seconds to load and index that many, and milliseconds to search them.

WebAssembly also seals the engine off. It opens files from strangers, so it's good that it can't touch anything else. And because one file does everything, the website, the Reddit app and the MCP server give the same answers.

### No framework

There are nine screens and one person maintaining them. Plain JavaScript modules load as they are, with nothing to install, update or build. It also means no outside code runs on the page.

### It checks every post itself

Search services match loosely. Ask for "handshake ai" and you get posts about network handshakes and posts about AI. The first version showed those, and it was useless for a real search.

Now the engine reads each post and decides whether it names the thing, only shares the words, or neither. It knows that `HandshakeAI`, `handshake-ai` and `#handshakeai` are the same name, and that `HAI` in capitals isn't the Hindi word "hai". Posts that only share the words are one click away.

### Phrases, not AI

What counts as a complaint or a request is decided by a [list of phrases](../engine/src/words/signals.txt). An AI model would catch more, but it would cost money or a large download, send posts to another company, and give answers nobody can check. A phrase list is free, private and instant, and the app can always show which words matched.

The price: it misses sarcasm and unusual wording, and works only in English.

### It counts people, not posts

Ten angry posts from one account are one unhappy person. Every number in the app is a count of people.

### It doesn't scrape Reddit

This was the hardest part. Reddit [forbids collecting its data](sources-and-rules.md#reddit) without permission, whether or not you're signed in, and stopped accepting requests for API access on 31 October 2026.

So there are three honest ways in, and no others:

1. **An app inside Reddit,** on Reddit's own platform. It reads Reddit live and can't send anything out.
2. **Your own files.** Reddit gives everyone a copy of their own data, and you can save a page yourself.
3. **An independent archive,** when it's up.

### It's built to be passed to an AI, carefully

Reports are sized for a chosen number of words, with a numbered source for every quote. Posts are written by strangers, and some of them try to give orders to AI tools, so those are removed and the rest are labelled as evidence. [More on that](security.md).

## What didn't work

- **Relying on the Reddit archive.** It stopped collecting new posts on 17 December 2026 and then stopped answering. That's why the version inside Reddit exists, and why the website keeps a search waiting and finishes it once the archive is back.
- **The first design.** It had a separate page for each job and too much on every screen. It was replaced by one box to search and one place to read.
- **Reading big archives.** For three days, Reddit archives that unpack to more than about 1 GB stopped the engine. Checking the libraries for security problems is what brought it to light.
- **Trusting the oldest Node.js.** Node.js 20 can forget a time limit when it tidies up its memory, so the MCP server sometimes waited forever. Testing on the oldest supported version is what caught it.
- **Tests that looked too soon.** Several failed on GitHub's slower computers because they checked the screen before it had finished changing. They now wait until it stops.

## How it's tested

| What | How |
| --- | --- |
| The engine | 64 tests in Rust, including thousands of damaged files |
| The website | 30 tests that use the real app in a real browser, with every outside service imitated |
| The Reddit app | 13 tests with Reddit's real library, on top of an imitation of Reddit |
| The MCP server | 12 tests with the official MCP client, on Linux and Windows whenever it changes, and on a Mac before a release |
| The command line | 12 tests |
| The live site | Opened after every update in Chrome, Firefox and Safari's engine |
| The real services | Asked every Monday whether they still answer |

What hasn't been tested: the Reddit app on Reddit itself. It needs someone to sign in and start it.
