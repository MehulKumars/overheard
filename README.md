<p align="center">
  <a href="https://mehulkumars.github.io/overheard/"><img src="site/icon-192.png" alt="" width="72"></a>
</p>

<h1 align="center">Overheard</h1>

<p align="center">
  See what people really say about something.<br>
  One search across the places people talk, with a source for every quote.
</p>

<p align="center">
  <a href="https://github.com/MehulKumars/overheard/actions/workflows/site.yml"><img src="https://github.com/MehulKumars/overheard/actions/workflows/site.yml/badge.svg?branch=main" alt="Test and publish"></a>
  <a href="https://github.com/MehulKumars/overheard/releases/latest"><img src="https://img.shields.io/github/v/release/MehulKumars/overheard?label=release&color=ffe83d" alt="Newest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-ffe83d" alt="MIT licence"></a>
</p>

<p align="center">
  <b><a href="https://mehulkumars.github.io/overheard/app/">Open the app</a></b> &nbsp;|&nbsp;
  <a href="https://mehulkumars.github.io/overheard/app/#/sample">Look at an example</a> &nbsp;|&nbsp;
  <a href="mcp/README.md">Add it to an AI assistant</a> &nbsp;|&nbsp;
  <a href="docs/README.md">Documentation</a>
</p>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/screen-posts-dark.webp">
  <img src="docs/img/screen-posts.webp" alt="A list of posts on the left, and on the right one conversation with its replies nested below">
</picture>
</p>

Overheard searches Bluesky, Hacker News, App Store reviews, Lemmy, Stack Exchange, GitHub, YouTube and Reddit. You read the conversations, see the gist, and export a report where every quote links back to its source.

It's free and open source. There's no account, no tracking and no server: everything runs in your browser and stays there.

## Three ways to use it

| | Best for | Start |
| --- | --- | --- |
| **On the web** | Searching many places at once | [Open the app](https://mehulkumars.github.io/overheard/app/) |
| **Inside Reddit** | Live Reddit: the newest posts and every reply. It's new, and hasn't been tried on Reddit itself yet. | [Start your own copy](reddit-app/README.md#running-your-own-copy) |
| **In an AI assistant** | Asking Claude, Cursor, Codex and others in your own words | [Set it up](mcp/README.md#set-it-up) |

![Typing a name, choosing from the subreddits it found, and opening a conversation with its replies](site/img/reddit.webp)

*The version inside Reddit, with invented posts.*

## What it does

- **Finds the name, not just the words.** Search services match loosely, so "handshake ai" brings back posts about network handshakes. Overheard checks each post, shows the ones that really name Handshake AI, newest first, and keeps the rest one click away. If it goes by two names, write `Handshake AI or HAI`.
- **Finds the subreddits.** As you type, it lists the subreddits named after your search and ticks the obvious ones.
- **Gets whole communities.** Every post, every reply and the replies to those, between any two dates, up to 100,000 at a time.
- **Sums it up.** What people complain about, ask for and praise, each with a quote. Counts are of people, not posts.
- **Opens files.** Saved Reddit threads, your Reddit account export, `.jsonl` archives of any size, `.zst` archives up to about 1 GB unpacked and often more, spreadsheets and transcripts.
- **Exports.** Reports with numbered sources, whole conversations as Markdown, CSV and JSON.

There's also a [video tool](https://mehulkumars.github.io/overheard/app/#/video) that takes a picture each time the screen changes in a recording and puts it beside the transcript.

## How it works

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/overview-dark.webp">
  <img src="docs/img/overview.webp" alt="Three columns: the website, the version inside Reddit, and AI assistants. Each fetches posts its own way, and all three pass them to the same WebAssembly engine, which sends back answers.">
</picture>
</p>

One engine, written in Rust and compiled to WebAssembly, does the reading, searching and counting in all three. In our test, fifty thousand posts loaded and indexed in about two and a half seconds, and searches after that took milliseconds.

[Architecture](docs/architecture.md) shows each part in detail. [How it was built](docs/how-it-was-built.md) explains the choices.

## Security and privacy

Everything Overheard shows was written by strangers, so nothing that arrives is trusted.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/security-dark.webp">
  <img src="docs/img/security.webp" alt="Posts, files and links come in from outside through a barrier: the browser blocks any address that isn't on Overheard's list. The page passes posts to a sealed engine. What you take away passes a last check.">
</picture>
</p>

- Usernames become codes as soon as a post is read.
- The browser blocks connections to anything but the listed services.
- Posts that try to give orders to AI tools are left out of reports. No filter catches them all.

[Security and privacy](docs/security.md) covers the risks, what stops each one, and where it falls short. To report a problem, see the [security policy](SECURITY.md).

## Good to know

- **The website can't read Reddit live.** Reddit [closed its public API](docs/sources-and-rules.md#reddit) to new apps and forbids scraping. The website uses a volunteer archive that's often down, and files you already have. For live Reddit, use the version inside Reddit.
- **Complaints, praise and so on are matched phrases, not understanding.** They're in English and miss sarcasm. The app always shows which words matched.
- **YouTube needs your own free key.** The app explains how to get one.

## Documentation

| | |
| --- | --- |
| [Architecture](docs/architecture.md) | The parts, how data moves, and what's saved |
| [Every page](docs/pages.md) | A map of the screens, with pictures |
| [How it was built](docs/how-it-was-built.md) | The choices, what didn't work, and how it's tested |
| [Security and privacy](docs/security.md) | The risks and what stops them |
| [Sources and their rules](docs/sources-and-rules.md) | What each service allows |
| [What else is out there](docs/landscape.md) | Similar tools, and when to choose them |
| [MCP server](mcp/README.md), [Reddit app](reddit-app/README.md), [command line](cli/README.md) | Setting up each one |
| [Changelog](CHANGELOG.md) | What changed |

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or later. The site is plain files, so there's nothing to build.

```bash
git clone https://github.com/MehulKumars/overheard
cd overheard
node scripts/serve.mjs        # then open http://localhost:8080
```

To put it on your own web address, copy the `site` folder to any web host, or unpack `overheard-site.zip` from the [newest release](https://github.com/MehulKumars/overheard/releases/latest).

Want to change something? [Contributing](CONTRIBUTING.md) covers the engine, the tests and how to add a source.

## Licence

[MIT](LICENSE). The typeface, Hanken Grotesk, is under the SIL Open Font License.

Overheard is independent and isn't affiliated with any of the services it searches. You're responsible for following the rules of the sources you use.
