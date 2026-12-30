# Contributing

Thanks for helping. Bug reports, ideas and code are all welcome.

- **Something's broken, or you have an idea?** [Open an issue](https://github.com/MehulKumars/overheard/issues/new/choose). For a security problem, follow the [security policy](SECURITY.md) instead.
- **Small fix?** Send a pull request.
- **Something bigger?** Open an issue first, so nobody's work is wasted.

## Setting up

You need [Node.js](https://nodejs.org) 22 or later. For the engine you also need [Rust](https://rustup.rs), and for the command-line tool Python 3 and ffmpeg.

```bash
git clone https://github.com/MehulKumars/overheard
cd overheard
npm ci && npx playwright install chromium
npm start                     # http://localhost:8080
```

Change a file in `site/`, reload the page, and you'll see it. There's no build step.

## Where things are

| Folder | What's in it |
| --- | --- |
| `engine/` | The Rust engine: reading formats, searching, counting, reports. No browser code. |
| `site/` | The front page, and the app in `site/app`. Plain JavaScript modules. |
| `mcp/` | The server for AI assistants. Uses the engine and the site's sources. |
| `reddit-app/` | The version inside Reddit. Uses the engine and most of the site. |
| `cli/` | The Python command-line tool |
| `scripts/` | Building, serving, checking the live site, and drawing the pictures |
| `tests/` | Tests for the website, the documents and the command line |
| `docs/` | These documents. Start with [architecture](docs/architecture.md). |

## Changing the engine

```bash
rustup target add wasm32-unknown-unknown
cargo test --manifest-path engine/Cargo.toml
./scripts/build-engine.sh     # writes site/engine.wasm
```

Commit the new `site/engine.wasm` with your change, so the site works straight from a clone. `wasm-opt` from [Binaryen](https://github.com/WebAssembly/binaryen) makes the file smaller. It's optional.

## Changing which phrases count

What counts as a complaint, a request or praise is in [`signals.txt`](engine/src/words/signals.txt). The rules for writing a phrase are at the top of the file. Then rebuild the engine.

## Adding a source

1. Read the service's rules first, and add what you find to [sources and their rules](docs/sources-and-rules.md). Overheard uses only official, public ways in. It never scrapes, signs in as someone, or gets around a block.
2. Teach the engine to read the service's replies in [`parse.rs`](engine/src/parse.rs), with a test.
3. Add the source to [`sources.js`](site/js/sources.js). Each one has `run`, `open` and `check`. The top of the file explains them.
4. Add its address to the `connect-src` list in [`site/app/index.html`](site/app/index.html). Without that, the browser blocks it.
5. Add an imitation of it to the tests, and a real request to [`live-check.mjs`](scripts/live-check.mjs).

## Before you send it

```bash
bash scripts/check.sh         # every test that matters for what you committed
bash scripts/check.sh all     # everything
```

GitHub runs the first one on every pull request. `git config core.hooksPath .githooks` makes it run before every push too.

The tests imitate every outside service, so they need no network and no keys. On GitHub they also run on Windows and in other browsers, when your change could matter there.

Please keep to these:

- **Nothing written by a stranger is trusted.** It goes onto the page as text. A test fails if any code turns text into HTML.
- **No new libraries on the website.** If one seems necessary, say why in the issue.
- **Plain words.** Error messages say what happened and what to do next.
- **It has to work with a keyboard, on a phone, and in dark mode.**

If you changed how a screen looks, run `node scripts/diagrams.mjs` to take its picture again. It needs Python with Pillow.

## Making a release

For maintainers.

1. Add the new version to the top of [CHANGELOG.md](CHANGELOG.md), and set the same number in `engine/Cargo.toml` and `mcp/package.json`. A test checks that they match.
2. Push to `main` and wait for the tests.
3. Run [**Test the MCP server**](https://github.com/MehulKumars/overheard/actions/workflows/mcp.yml) by hand. That's the one that also tries it on a Mac.
4. Run [**Make a release**](https://github.com/MehulKumars/overheard/actions/workflows/release.yml). It tests everything again, builds the files, signs them and publishes the notes.

The website doesn't wait for a release. Every change to `main` that passes its tests goes live.
