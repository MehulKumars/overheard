# Security and privacy

What Overheard protects against, how, and where it falls short. To report a problem, see [the security policy](../SECURITY.md).

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/security-dark.webp">
  <img src="img/security.webp" alt="Posts, files and links come in from outside through a barrier: the browser blocks any address that isn't on Overheard's list. The page passes posts to a sealed engine. What you take away passes a last check.">
</picture>
</p>

The main risk is simple: **everything Overheard shows was written by strangers.** So nothing that arrives is trusted, whether it comes from a service or a file.

## What could go wrong, and what stops it

| Risk | What stops it | Where |
| --- | --- | --- |
| A post contains code that runs in your browser | Text is only ever added to the page as text. There's no code that turns a string into HTML. The browser also refuses any script that isn't the site's own. | [`dom.js`](../site/js/dom.js), and the policy at the top of [`app/index.html`](../site/app/index.html) |
| A post hides a dangerous link | Only `http` and `https` links can be clicked. They open in a new tab that can't reach back. | `safeUrl` in [`dom.js`](../site/js/dom.js) |
| Your data is sent somewhere it shouldn't go | The browser blocks connections to anything but the site itself and the services on a fixed list. Requests carry no cookies and don't say which page they came from. | The same policy, and [`common.js`](../site/js/common.js) |
| A damaged or booby-trapped file | It's read by Rust code sealed inside WebAssembly, with limits on how far it can unpack. The tests open thousands of damaged files of every type. | [`zip.rs`](../engine/src/zip.rs), [`zst.rs`](../engine/src/zst.rs), [`hostile.rs`](../engine/tests/hostile.rs) |
| The engine itself goes wrong | It can do only two things outside its own memory: read the file you chose, and report that it crashed. It can't reach the network, the page or your saved searches. | [`lib.rs`](../engine/src/lib.rs) |
| A post tries to give orders to your AI tool | Hidden characters are removed. Posts with known phrases, such as "ignore previous instructions", are left out of reports and hidden from assistants. The rest is marked as written by strangers. | [`text.rs`](../engine/src/text.rs), [`index.rs`](../engine/src/index.rs), [`assistant.js`](../site/js/assistant.js) |
| A spreadsheet runs a formula from a post | Cells that start like a formula are turned into plain text. | `csv_cell` in [`dossier.rs`](../engine/src/dossier.rs) |
| A link makes you search for something | Links can fill in the box. Only you can press Search. | [`app.js`](../site/js/app.js) |

## What happens to people's names and yours

**The people quoted**

- Usernames become codes as soon as a post is read, with a different secret for each search. The username itself is never saved or shown.
- Counts are of people, but the app never lists or profiles them.
- Reports leave out email addresses, phone numbers and @names unless you turn that off. The other exports contain posts as they were written.
- Posts marked as deleted are skipped. Comments from YouTube are deleted after 30 days, as its rules require.

**You**

- There's no account, no tracking and no server. Searches and quotes are saved only in your browser.
- Each service you search sees your search and your internet address, as it would if you visited it yourself.
- Your YouTube key is kept in your browser and sent only to Google.

The [privacy page](https://mehulkumars.github.io/overheard/privacy.html) has the full version.

## How the project itself is protected

- **Few outside parts.** The website uses no outside JavaScript at all. The engine uses four small Rust libraries.
- **Exact versions.** Every library is locked, and GitHub workflows run other people's code only at exact versions. A test fails if one isn't.
- **Little access.** Workflows start with permission to read and nothing else. Only the steps that publish get more.
- **Signed releases.** Each [release](https://github.com/MehulKumars/overheard/releases) comes with GitHub's own record that the files were built from this code. To check one: `gh attestation verify overheard.mcpb --repo MehulKumars/overheard`
- **Scanning.** GitHub's CodeQL reads the code for security mistakes whenever code changes, and every week.

## Where it falls short

- **No filter catches every trick aimed at AI.** The list of phrases stops the common ones. Be careful with an assistant that can also send messages or change files.
- **Codes aren't perfect anonymity.** A quote can be found by searching for its words, and links lead to the original post. Think before you publish quotes from people who didn't expect it.
- **A shared address.** The site lives at `mehulkumars.github.io`, and browsers treat every project published there as one site. Any of them could read what Overheard saves. They all belong to the same person, but if that matters to you, [run your own copy](../README.md#run-it-yourself).
- **Framing.** GitHub Pages doesn't let a site stop others from showing it inside a frame. A link still can't start a search, but another page could show Overheard as if it were its own.
- **Your own computer.** Anyone who can use your browser profile can open your saved searches. **Settings** has a button that deletes everything.
- **The command-line tool** isn't sealed off like the website. It runs as an ordinary program with your access.
