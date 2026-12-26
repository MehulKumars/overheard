# Overheard

See what people really say about something.

One search across Reddit, YouTube, Bluesky, Hacker News, App Store reviews, Lemmy, Stack Exchange and GitHub. Read the conversations beside the list, see the gist, and export a report that links every quote to its source. It's a static web page: the engine is Rust compiled to WebAssembly and runs in a worker in your browser. There's no server, no account and no tracking.

**For live Reddit, there's a second version that runs inside Reddit itself**, on Reddit's own platform for apps: the newest posts from all of Reddit or the subreddits you pick, and every reply under them. No API key. [How to start it](reddit-app/README.md#running-your-own-copy).

![Typing a name, choosing from the subreddits it found, and opening a conversation with its replies](site/img/reddit.webp)

*The Reddit version, with invented posts.*

**[Open Overheard](https://mehulkumars.github.io/overheard/app/)** or **[look at an example](https://mehulkumars.github.io/overheard/app/#/sample)**

![A list of posts on the left, and on the right one conversation with its replies nested below](site/img/app.webp)

**AI assistants can use it too.** Its [MCP server](mcp/README.md) lets Claude, Cursor, Codex and others search, read whole conversations and quote people with links. [Set it up](mcp/README.md#set-it-up).

## What it does

**Finds the name, not the words.** Search services match loosely, so "handshake ai" brings back posts about network handshakes and about AI. Overheard checks every post and shows the ones that name Handshake AI (or HandshakeAI, or handshake-ai), newest first. Posts that only share the words are one click away. If it goes by two names, write `Handshake AI or HAI`.

**Finds the subreddits.** As you type, it lists the subreddits named after your search and ticks the obvious ones. You get everything posted in those, and the mentions from any others you pick.

**Gets whole subreddits.** Every post, every reply, and the replies to those, between any two dates, up to 100,000 at a time. Lemmy communities work too: type `technology@lemmy.world`.

**Sums it up.** The overview shows what people complain about, ask for and praise, each with a quote, when they said it, and what keeps coming up. Counts are of people, not posts. Click anything to narrow the list.

**Opens files.** Saved Reddit threads, your Reddit account export, archive dumps (`.jsonl` of any size, `.zst` up to about 1 GB unpacked, often more), spreadsheets, transcripts. Drop them on the page.

**Exports.** A report with numbered sources, sized for people or for an AI tool. Full conversations as Markdown with replies nested. CSV and JSON.

The filter box understands phrases, `OR`, `-exclude`, `prefix*`, and filters like `in:`, `score:>50` and `after:90d`.

There's also a [video tool](https://mehulkumars.github.io/overheard/app/#/video) that takes a screenshot each time the picture changes in a recording and places it beside the transcript.

## Things worth knowing

- **The website can't read Reddit live.** Reddit stopped accepting requests for API access on 31 October 2026, and its User Agreement forbids scraping whether or not you're signed in. The website uses the independent Arctic Shift archive and files you already have. For live Reddit, use [Overheard inside Reddit](reddit-app/README.md).
- **The Reddit archive may not answer.** It's run by volunteers, stopped receiving new posts on 17 December 2026, and was returning errors for every request when we last checked on 24 December. When it's down you can still attach subreddits: they wait with your search and are fetched when you open it after the archive is back. Reddit exports, saved threads and archive files work either way.
- **Complaints, praise and so on are matched phrases, not understanding.** The patterns are English and live in [`signals.txt`](engine/src/words/signals.txt). They miss sarcasm and unusual wording, which is why the app always shows what it matched.
- **Privacy is built in.** Usernames are hashed on arrival, posts marked as deleted are skipped, contact details are removed from reports, and the page's security policy blocks connections to anything but the listed sources.
- **Quotes can't boss your AI around.** Hidden characters are stripped, posts that contain instructions aimed at AI tools are kept out of reports, and every report says its quotes are evidence rather than orders.

## Run it yourself

The site is plain files with no build step for the page itself.

```bash
git clone https://github.com/MehulKumars/overheard
cd overheard
node scripts/serve.mjs        # http://localhost:8080
```

To change the engine you need Rust, and optionally `wasm-opt` from Binaryen for a smaller file:

```bash
rustup target add wasm32-unknown-unknown
./scripts/build-engine.sh
```

Tests:

```bash
npm install && npx playwright install chromium
npm test                      # engine, app in a real browser, command line
npm run live                  # asks the real services, so it needs a network

cd reddit-app && npm install && npm test    # the version inside Reddit, on an imitation of Reddit
cd mcp && npm install && npm test           # the MCP server, on made-up services
```

## Command line

`cli/overheard.py` fetches archive threads and turns videos into notes from a terminal. See [cli/README.md](cli/README.md).

## How it's put together

```
engine/     Rust. Importers, search index, analysis, reports. No browser code.
site/       The front page, and the app in site/app. Plain JavaScript modules, no framework.
mcp/        The server that lets AI assistants use it. Uses the engine and the site's sources.
reddit-app/ The version that runs inside Reddit. Uses the engine and most of the site.
cli/        Python command-line tool.
tests/      Browser tests with every outside service faked, and command-line tests.
docs/       Where the data comes from, what the rules are, and what else exists.
```

The page talks to the engine through three WebAssembly functions and JSON, so there's no generated glue code. In our test, fifty thousand posts loaded and indexed in about two and a half seconds, and searches after that took milliseconds. `.jsonl` archives are read in pieces and never loaded whole.

## Licence

[MIT](LICENSE). The bundled typeface, Hanken Grotesk, is under the SIL Open Font License.

Overheard is independent and isn't affiliated with any of the services it searches. You're responsible for following the rules of the sources you use.
