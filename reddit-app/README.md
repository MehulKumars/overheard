# Overheard

See what people on Reddit say about a product, a company or a topic, in one place.

Type a name. Overheard finds the subreddits where it comes up, reads the newest posts that mention it and the replies under them, and shows them as one tidy list, newest first. Beside the list is a summary: what people ask for, complain about and praise, with a quote for each. Open any post to read the whole conversation, including replies to replies.

It's for anyone who wants to know what a community thinks before deciding something: people choosing a product, makers looking for what to fix, moderators preparing a summary for their members.

## Using it

1. Open the Overheard post in the subreddit and press **Open Overheard**.
2. Type a name, such as `handshake ai`. Two names for one thing work too: `handshake ai or HAI`.
3. Under the search box are the subreddits it found. The ones named after your topic are already on. Switch others on or off, add one yourself, or untick **All of Reddit** to look only in the ones you chose.
4. Choose how far back to look, or pick exact dates.
5. Press **Search**. Posts appear as they arrive.

**Get whole subreddits** reads every post in a subreddit over the period you choose, with every reply.

**Keep** puts a quote in your report. **Export > Report with sources** makes a short written summary with a link for every quote.

## What to know

- Reddit lists only a subreddit's newest 1,000 posts. In a very busy one that may be a few days. The app says how far back it got, and adds the most voted older posts from the period.
- Reddit's search looks at posts, not at comments. Comments are read from the posts it finds.
- Private subreddits, deleted posts, removed posts and adult content are left out.
- Posts are only for reading. The app never posts, votes, comments or sends messages. The one thing it creates is the post that opens it.

## Privacy

- Nothing leaves Reddit. The app has no outside connections: they're switched off in its settings.
- Usernames are replaced by codes before they reach the screen. People are counted, never named, listed or profiled.
- Nothing anyone wrote is stored. Your browser remembers what you searched for, and the posts are read from Reddit again each time, so anything deleted there is gone here too.
- No AI service is involved. The summary comes from ordinary code that runs in your browser.

## Setting it up in a subreddit

Install the app. It adds a post called "Overheard: see what people say about something". Pin that post if you like. If it's ever removed, open the subreddit's menu and choose **Add an Overheard post**. There's nothing to configure.

Something wrong, or an idea? Comment on the Overheard post.

---

## Running your own copy

This is the version of [Overheard](../README.md) that runs inside Reddit, on Reddit's own platform for apps ([Devvit](https://developers.reddit.com/docs)). It uses the same screens and the same WebAssembly engine as the website. It needs no API key, and Reddit hosts it for free.

It's new: tested with Reddit's real library and an imitation of Reddit, and not yet on Reddit itself. If something doesn't work, [say what the window or the page showed](https://github.com/MehulKumars/overheard/issues).

**On Windows:** [download Overheard](https://github.com/MehulKumars/overheard/archive/refs/heads/main.zip), unzip it, open the `reddit-app` folder and double-click `start.cmd`. **Anywhere else:** `node start.mjs` in this folder. You need [Node.js](https://nodejs.org) 24.

The first time, your browser opens so you can sign in to Reddit and name the app. Reddit then makes a private test subreddit for you, with the Overheard post in it. Only you can see it. Open the address the window shows, and that's it: the app stays there after you close the window.

To let other people use it, run `npm run publish-app`. Reddit reviews every app first, which usually takes up to a week.

| | |
|---|---|
| `src/server.mjs` | Reads Reddit through Reddit's library |
| `src/sources.js`, `src/store.js`, `src/host.js` | The three files that differ from the website |
| `build.mjs` | Puts them together with `../site` |
| `test/fake-reddit.mjs` | An imitation of Reddit, for testing without it |

`npm test` runs the built app in a browser on top of Reddit's real library and the imitation. `npm run try` opens the same thing for you to click around in, and `node test/film.mjs` films it for the front page.
