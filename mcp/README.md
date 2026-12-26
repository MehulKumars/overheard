# Overheard for AI assistants

An [MCP](https://modelcontextprotocol.io) server that lets an assistant find what people say about a product, company or topic, and read the conversations, with a link for every quote.

It runs on your own computer, inside the AI app you add it to. It only reads: it never posts, votes or signs in anywhere. It keeps nothing after you close the app.

Once it's added, ask in your own words:

> What do people think of Notion lately? Show me the posts.

> Read the longest conversation and tell me both sides.

## Set it up

### Claude on your computer

1. Download **[overheard.mcpb](https://mehulkumars.github.io/overheard/downloads/overheard.mcpb)**.
2. Double-click it and press **Install**. The YouTube key is optional, so you can leave it empty.

If nothing opens, do it from the Claude app: **Settings > Desktop app**, **Manage** next to Extensions, **Advanced settings**, **Install Extension…**, and choose the file.

### Other apps

You need [Node.js](https://nodejs.org) 20.3 or later. Download **[overheard-mcp.mjs](https://mehulkumars.github.io/overheard/downloads/overheard-mcp.mjs)** and put it somewhere it can stay. It's one file with everything in it.

**Claude Code**

```bash
claude mcp add --scope user overheard -- node /full/path/to/overheard-mcp.mjs
```

**Codex**

```bash
codex mcp add overheard -- node /full/path/to/overheard-mcp.mjs
```

**Cursor, Windsurf, Gemini CLI and most others** use a settings file with this in it:

```json
{
  "mcpServers": {
    "overheard": {
      "command": "node",
      "args": ["/full/path/to/overheard-mcp.mjs"]
    }
  }
}
```

**VS Code** uses the same, in `.vscode/mcp.json`, with `"servers"` instead of `"mcpServers"`.

On Windows, write the path with two backslashes each time: `"C:\\Users\\you\\overheard-mcp.mjs"`.

To include YouTube comments, add your own [free YouTube key](https://console.cloud.google.com/apis/library/youtube.googleapis.com) as an environment variable named `YOUTUBE_API_KEY`.

### Where it doesn't work

Assistants that run only on a website or a phone can't start a program on your computer. They need a server that's online all the time, and Overheard doesn't have one.

There's a package named `overheard` on npm that has nothing to do with this project. Don't install it.

## What it can do

| Tool | What it does |
| --- | --- |
| `search_topic` | Finds posts and replies that mention a name, and sums up what kind of things people say |
| `read_community` | Reads everything in one Lemmy community over a period |
| `list_conversations` | Lists and filters what a search found |
| `read_conversation` | Reads one post with all its replies, nested |
| `find_quotes` | Finds complaints, requests, questions, praise, talk about price, switching or workarounds |
| `write_report` | Writes a report with a numbered source for every quote |
| `check_platforms` | Says which platforms are answering |

It searches Bluesky, Hacker News, App Store reviews and Lemmy by default, Stack Exchange and GitHub issues when the assistant asks for them, and YouTube when you've added a key.

**Reddit** is included only while the volunteer archive it reads from is up, which it often isn't. Live Reddit works in [Overheard inside Reddit](../reddit-app/README.md), which can't feed an outside assistant, because Reddit's rules limit where its apps may send posts.

## Safety

- **Hidden instructions.** Some posts try to give orders to AI tools. The ones Overheard recognises are left out, and everything else is marked as written by strangers. No filter catches everything, so be careful with an assistant that can also send messages or change files.
- **Privacy.** Usernames are left out. What the server finds goes to your assistant, so the company behind it sees that too. [More](https://mehulkumars.github.io/overheard/privacy.html)
- **Your computer.** It contacts only the platforms listed above. It doesn't read or write your files.

## Working on it

The server uses the website's own engine, sources and tools (`../site/js/assistant.js`), so both stay the same.

```bash
cd mcp
npm install
npm test        # uses the official MCP client and made-up services
npm run live    # asks the real services
```

`src/server.mjs` speaks MCP, both the 2026-07-28 version and the older ones. `src/desk.mjs` runs the searches. `build.mjs` packs it all into `dist/`.
