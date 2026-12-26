# Changelog

What changed for people who use Overheard. The website always runs the newest version.

## 1.2.0 (27 December 2026)

**New**

- AI assistants can use Overheard. The [MCP server](mcp/README.md) works in Claude, Cursor, Codex and others, and gives them seven tools that only read.
- The site has [`llms.txt`](https://mehulkumars.github.io/overheard/llms.txt), a sitemap and plain-text pages for assistants that visit it.
- Links can fill in a search, such as `app/#/?q=handshake%20ai`. They never start one by themselves.

**Fixed**

- Big Reddit archives (`.zst`) no longer stop the engine. An archive that unpacks to more than about 1 GB is read in full when it can be. When it can't, you get everything up to that point and a note about how to read the rest.

- On Node.js 20, the MCP server could wait forever for a platform that had stopped answering. It now always gives up in time.

**Security**

- Links in files you open are checked before they can be clicked, on every screen. A tampered file could put a bad address behind one of them.
- Updated the library that unpacks `.zst` files. A small, specially made file could use up the browser tab's memory ([RUSTSEC-2026-0344](https://rustsec.org/advisories/RUSTSEC-2026-0344)). It couldn't read or change anything.
- Replaced two packages with known holes in the tools used to build the project. Neither was ever part of what people download.
- Every file type the app opens is now tested with thousands of damaged files each time the code changes.

## 1.1.0 (25 December 2026)

**New**

- A second version that [runs inside Reddit](reddit-app/README.md) and reads it live: the newest posts from all of Reddit or the subreddits you pick, with every reply.

## 1.0.0 (24 December 2026)

**New**

- The website: one search across Bluesky, Hacker News, App Store reviews, Lemmy, Stack Exchange, GitHub, YouTube with your own key, and a Reddit archive.
- Finds posts that really name your topic, and suggests subreddits as you type.
- Whole subreddits and Lemmy communities between two dates, with replies to replies.
- Opens saved Reddit threads, Reddit account exports, archive dumps, spreadsheets and transcripts.
- Reports that link every quote to its source, and exports as Markdown, CSV and JSON.
- A video tool that puts a picture of each screen beside the transcript.
