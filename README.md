# Overheard

Find out what people say about something, with receipts.

Overheard collects posts and comments from public communities, highlights the complaints, requests, prices and workarounds in them, and writes a brief that links every quote to its source. It's a static web page: the engine is Rust compiled to WebAssembly and runs in a worker in your browser. There's no server, no account and no tracking.

**[Open Overheard](https://mehulkumars.github.io/overheard/app/)** or **[try it with sample posts](https://mehulkumars.github.io/overheard/app/#/sample)**

![A post opened to show its replies nested under each other, with key phrases highlighted](site/img/posts.webp)

## What it does

**Search.** Type what you want to know about and pick the platforms: Reddit, YouTube, Hacker News, Stack Exchange, Lemmy, GitHub.

**Get a whole subreddit.** Every post, every reply, and the replies to those, for whatever period you choose, up to 100,000 items at a time. Works for Lemmy communities too.

**Open files.** Saved Reddit threads, your Reddit account export, `.jsonl` and `.zst` archive dumps of any size, spreadsheets, transcripts.

Then read what came back:

| Tab | What you get |
| --- | --- |
| Posts | Every post, with its replies nested underneath as deep as they go |
| Highlights | What people complain about, ask for, pay for, switch between, work around and praise, with the matching phrase marked |
| Themes | Phrases many different people use, ranked by how many people, not how many posts |
| Trends | Activity over time, and which phrases are rising or fading |
| Compare | Up to four names side by side: what people like, what they don't, and who switched from what to what |
| Places | Which communities the talk happened in, and what sites people recommend |
| Brief | A cited summary sized for people or for an AI tool, with ready-made prompts |

One filter applies to every tab and every download. It understands phrases, `OR`, `-exclude`, `prefix*`, and filters like `in:`, `signal:`, `score:>50` and `after:90d`. Download everything as Markdown with replies nested, CSV, JSON or JSONL.

There's also a [video tool](https://mehulkumars.github.io/overheard/app/#/video) that takes a screenshot each time the picture changes in a recording and places it beside the transcript.

## Things worth knowing

- **You can't log in with Reddit.** Reddit stopped accepting requests for API access on 31 October 2026, and its User Agreement forbids scraping whether or not you're signed in. Overheard uses the independent Arctic Shift archive and files you already have. [More on the rules](docs/sources-and-rules.md).
- **The Reddit archive may not answer.** It's run by volunteers, stopped receiving new posts on 17 December 2026, and was returning errors for every request when we last checked on 24 December. Settings has a button that checks it. Reddit exports, saved threads and archive files work either way.
- **Signals are matched phrases, not understanding.** The patterns are English and live in [`signals.txt`](engine/src/words/signals.txt). They miss sarcasm and unusual wording, which is why the app always shows what it matched.
- **Privacy is built in.** Usernames are hashed on arrival, posts marked as deleted are skipped, contact details are removed from briefs, and the page's security policy blocks connections to anything but the listed sources.
- **Quotes can't boss your AI around.** Hidden characters are stripped, posts that contain instructions aimed at AI tools are kept out of briefs, and every brief says its quotes are evidence rather than orders.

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
```

## Command line

`cli/overheard.py` fetches archive threads and turns videos into notes from a terminal. See [cli/README.md](cli/README.md).

## How it's put together

```
engine/    Rust. Importers, search index, analysis, briefs. No browser code, 51 tests.
site/      The front page, and the app in site/app. Plain JavaScript modules, no framework.
cli/       Python command-line tool.
tests/     Browser tests with every outside service faked, and command-line tests.
docs/      Where the data comes from, what the rules are, and what else exists.
```

The page talks to the engine through three WebAssembly functions and JSON, so there's no generated glue code. In our test, fifty thousand posts loaded and indexed in about two and a half seconds, and searches after that took milliseconds. Large archives are read in pieces and never loaded whole.

## Licence

[MIT](LICENSE). The bundled typefaces, Golos Text and Literata, are under the SIL Open Font License.

Overheard is independent and isn't affiliated with Reddit, YouTube, Google, Hacker News, Stack Exchange, Lemmy or GitHub. You're responsible for following the rules of the sources you use.
