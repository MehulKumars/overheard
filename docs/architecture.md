# Architecture

How Overheard works, from the outside in. For why it's made this way, see [how it was built](how-it-was-built.md).

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/overview-dark.webp">
  <img src="img/overview.webp" alt="Three columns: the website, the version inside Reddit, and AI assistants. Each fetches posts its own way, and all three pass them to the same WebAssembly engine, which sends back answers.">
</picture>
</p>

There are three ways to use it, and they share almost everything. What differs is where the posts come from and what gets saved.

| | The website | Inside Reddit | AI assistants |
| --- | --- | --- | --- |
| Runs in | Your browser | A Reddit post, with a small server on Reddit | A program on your computer |
| Reads | Eight services, straight from your browser | Live Reddit, through Reddit's own library | The same services as the website |
| Saves | Everything, in this browser only | Your searches, never the posts | Nothing |
| Code | [`site/`](../site) | [`reddit-app/`](../reddit-app) | [`mcp/`](../mcp) |

There's no Overheard server. The website is a folder of plain files that any web host can serve.

## The website

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/website-dark.webp">
  <img src="img/website.webp" alt="The website's parts. Screens start a search. Collecting asks each service, passes posts to the engine and saves a compressed copy. Screens put questions to the engine and draw its answers.">
</picture>
</p>

Everything is plain JavaScript modules with no framework and no build step, about 2,700 lines. The page asks the engine a question in JSON and draws the answer. It never searches or counts anything itself.

## What happens when you search

```mermaid
sequenceDiagram
  actor You
  participant Page
  participant Service as Each service
  participant Engine
  participant Saved as Saved in your browser

  You->>Page: Type a name
  Page->>Service: Which subreddits are named after it?
  Service-->>Page: A few, the obvious ones ticked
  You->>Page: Search
  par Every platform at once
    loop Until there's no more
      Page->>Service: The next page of results
      Service-->>Page: Posts that may or may not fit
      Page->>Engine: Read these
      Engine-->>Page: What was new, and which posts really name it
      Page-->>You: The list grows
      Page->>Service: The replies under those posts
    end
  end
  Page->>Engine: Give me a clean copy
  Page->>Saved: Compress and keep it
```

Three details matter here:

- **The engine decides what to fetch next.** Services match loosely, so the page asks for replies only under posts the engine says really name your topic.
- **Every step is kept.** Each source hands over one reply at a time. If a service fails halfway, or you press Stop, whatever already arrived stays.
- **Requests are polite.** [`common.js`](../site/js/common.js) leaves a gap between requests to the same service, waits when one asks it to slow down, and gives up with a plain explanation.

### How one platform's search can end

| | What happened | What's next |
| --- | --- | --- |
| **Done** | There were no more results | Check for new posts whenever you like |
| **Stopped** | You pressed Stop | What arrived is kept, and you can carry on later |
| **Failed** | The service refused or broke | What arrived is kept, and the page says what went wrong |
| **Waiting** | The Reddit archive is down | It's fetched when you open the search again and the archive is back |

One platform failing never affects the others.

## Inside the engine

About 7,000 lines of Rust, tests included. It compiles to one file of 390 KB, compressed. There's no browser code in it, so the same code runs in ordinary tests.

```mermaid
flowchart TD
  bytes["A service's reply, or a file"] --> sniff
  sniff["<b>Recognise it</b><br>parse.rs<br>over a dozen formats, by content rather than name"]
  sniff --> tidy["<b>Tidy it</b><br>text.rs<br>to plain text, without hidden characters"]
  tidy --> voice["<b>Swap the username for a code</b><br>different in every search"]
  voice --> about["<b>Does it name the topic?</b><br>about.rs<br>names it, only shares the words, or neither"]
  about --> index["<b>Index it</b><br>index.rs<br>words, phrases, copies, threads"]
  index --> ask(["A question from the page"])
  ask --> rows["The list<br>newest first"]
  ask --> thread["One conversation<br>replies nested"]
  ask --> overview["The overview<br>who says what, and when"]
  ask --> report["A report<br>dossier.rs"]
```

- **Talking to it.** The engine has three functions the page can call: `take_memory`, `give_memory` and `call`. A request is JSON, sometimes with bytes beside it. A reply is JSON, bytes or an error. That's why there's no generated glue code. See [`lib.rs`](../engine/src/lib.rs).
- **Searching.** Words are reduced to their stems and ranked with BM25, the standard formula for text search, with a small lift for highly rated posts. Near-identical posts are found by comparing fingerprints and folded into one.
- **Sorting by kind.** Complaints, requests, questions, money, switching, workarounds and praise are matched by phrases in [`signals.txt`](../engine/src/words/signals.txt), a text file anyone can edit. No AI is involved, and the app always shows which words matched.
- **Counting.** Every count is of people, not posts, so one loud account can't look like a crowd.
- **Crashing.** If a file is more than the browser can hold, the worker is replaced with a new one and your saved search is loaded again.

## What gets saved

```mermaid
erDiagram
  SEARCH ||--|{ BATCH : "one per platform or file"
  BATCH ||--o{ POST : holds
  SEARCH ||--o{ QUOTE : "you kept"
  POST ||--o{ POST : "replies to"
  SEARCH {
    text name
    text about "what you searched for"
    text salt "makes this search's codes its own"
  }
  BATCH {
    text source
    object recipe "how to fetch it again"
    number count
  }
  POST {
    text id "such as hn:12345"
    text title
    text body
    number voice "a code, never a username"
    number created
    text url "back to the original"
    number expires "YouTube only: 30 days"
  }
  QUOTE {
    text text
    text note "yours"
  }
```

It all lives in your browser's own database (IndexedDB), compressed. A backup file leaves the salt out, so nobody can use the file to test whether a certain username is in it.

## Opening files

```mermaid
flowchart TD
  file["You open a file"] --> kind{"What is it?"}
  kind -->|".jsonl"| stream["Read in pieces<br>any size"]
  kind -->|".zst"| zst["Unpacked in pieces<br>keeping up to 960 MB in memory"]
  kind -->|"everything else"| whole["Read in one go<br>up to 60 MB"]
  zst --> far{"Does it refer back<br>further than that?"}
  far -->|no| all["All of it is read"]
  far -->|yes| part["Everything before that point is read,<br>and the app says how to get the rest"]
  stream --> filter["Your filters run on each line<br>before anything is kept"]
  all --> filter
  part --> filter
  filter --> engine[("The engine")]
  whole --> engine
```

Reddit's `.zst` archives ask for 2 GB of memory in one piece, which a browser can't give. Most unpack to less than that and never need it. [`zst.rs`](../engine/src/zst.rs) explains the trick.

## Inside Reddit

```mermaid
sequenceDiagram
  actor You
  participant App as Overheard, in a Reddit post
  participant Server as Its server, on Reddit
  participant Reddit

  You->>App: Search
  App->>Server: Find posts that mention it
  Server->>Reddit: Reddit's own library
  Reddit-->>Server: Posts, with usernames
  Note over Server: Usernames become codes.<br>Deleted and adult posts are dropped.
  Server-->>App: Posts, without usernames
  App->>Server: The replies under these posts
  Note over Server: Stops after 20 seconds<br>and says what's left
  Server-->>App: Replies, and where to carry on
  App-->>You: The same screens as the website
```

The screens and the engine are the website's own files. Three are swapped when the app is built: where posts come from (`sources.js`), what's saved (`store.js`), and a few settings (`host.js`). The app has no outside connections, and that's switched off in its settings rather than only avoided in the code.

## AI assistants

```mermaid
sequenceDiagram
  actor You
  participant Assistant
  participant MCP as Overheard, on your computer
  participant Service as The services

  You->>Assistant: What do people think of it?
  Assistant->>MCP: search_topic
  par Every platform at once
    MCP->>Service: The website's own code
    Service-->>MCP: Posts and replies
  end
  Note over MCP: Answers within 45 seconds<br>with whatever has arrived
  MCP-->>Assistant: Conversations, with links and a warning<br>that strangers wrote them
  Assistant->>MCP: read_conversation
  MCP-->>Assistant: One post and its replies
  Assistant-->>You: An answer that quotes its sources
```

The seven tools are written once, in [`assistant.js`](../site/js/assistant.js). The [MCP server](../mcp/README.md) offers them to apps such as Claude and Cursor. The website offers the same ones to assistants built into a browser, where the browser supports it.

## From a change to the live site

```mermaid
flowchart LR
  push["A change to main"] --> engine["<b>Engine</b><br>built and tested,<br>if it changed"]
  engine --> test["<b>Website</b><br>tested, and opened in Chrome,<br>Firefox and Safari's engine,<br>if it changed"]
  engine --> pack["<b>Downloads</b><br>for AI assistants,<br>built and tested"]
  test --> publish["<b>Publish</b>"]
  pack --> publish --> live["<b>Open the live site</b><br>in real browsers,<br>and offline"]
  push --> others["<b>Everything else</b><br>documents, command line,<br>MCP server, Reddit app,<br>each if it changed"]
  weekly["Every Monday"] --> real["<b>Ask the real services</b><br>are they still answering?"]
```

If the site fails a test, it isn't published. Tests are skipped only when exactly the same files have already passed them, so a small change goes through quickly and an untested one can't. The site keeps working offline: a service worker ([`sw.js`](../site/sw.js)) always asks the network first and falls back to its own copy.
