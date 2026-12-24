# Overheard

Find out what people say about something, with receipts.

Overheard collects posts and comments from public communities, highlights the complaints, requests, prices and workarounds in them, and writes a brief that links every quote to its source. It's a static web page: the engine is Rust compiled to WebAssembly and runs in a worker in your browser. There's no server, no account and no tracking.

**[Open Overheard](https://mehulkumars.github.io/overheard/app/)** or **[try it with sample posts](https://mehulkumars.github.io/overheard/app/#/sample)**

![The Signals screen, with seven colour-coded counts above a list of quotes whose key phrases are highlighted](site/img/signals.webp)

## What it does

| Screen | What you get |
| --- | --- |
| Collect | Searches the Reddit archive, Hacker News, Stack Exchange, Lemmy, GitHub issues and YouTube comments. Opens Reddit account exports, saved threads, `.jsonl` and `.zst` archive dumps, CSV files and transcripts. Run a search again and it adds only what's new. |
| Read | Full-text search with phrases, `OR`, `-exclude`, `prefix*`, and filters like `in:`, `signal:`, `score:>50`, `after:90d` and `link:` |
| Signals | Seven kinds of statement (complaints, requests, questions, money, switching, workarounds, praise), each with the matching phrase highlighted |
| Themes | Phrases many different people use, ranked by how many people, not how many posts |
| Trends | Activity over time, and which phrases are rising or fading |
| Compare | Up to four names side by side: what people like, what they don't, and who switched from what to what |
| Places and links | Which communities the talk happened in, which share members, and what sites people recommend |
| Video | A screenshot each time the picture changes in a recording, placed beside its transcript |
| Brief | A cited Markdown brief sized to a token budget, with ready-made prompts for AI tools. Also CSV, JSON and JSONL. |

The filter at the top of the app applies to every screen, so you can get the themes or the brief for one slice of your data.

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
engine/    Rust. Importers, search index, analysis, briefs. No browser code, 50 tests.
site/      The front page, and the app in site/app. Plain JavaScript modules, no framework.
cli/       Python command-line tool.
tests/     Browser tests with every outside service faked, and command-line tests.
docs/      Where the data comes from, what the rules are, and what else exists.
```

The page talks to the engine through three WebAssembly functions and JSON, so there's no generated glue code. In our test, fifty thousand posts loaded and indexed in about two and a half seconds, and searches after that took milliseconds. Large archives are read in pieces and never loaded whole.

## Licence

[MIT](LICENSE). The bundled typefaces, Golos Text and Literata, are under the SIL Open Font License.

Overheard is independent and isn't affiliated with Reddit, YouTube, Google, Hacker News, Stack Exchange, Lemmy or GitHub. You're responsible for following the rules of the sources you use.
