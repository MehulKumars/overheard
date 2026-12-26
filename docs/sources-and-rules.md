# Sources and their rules

Checked 24 December 2026. This is a summary for people deciding whether to use a source. It isn't legal advice.

## Reddit

| Date | What changed |
| --- | --- |
| 11 Nov 2025 | Self-service API keys ended. New access needed approval. |
| 30 May 2026 | Reading `.json` pages without logging in began returning errors. |
| 31 Oct 2026 | Reddit stopped accepting requests for public API access. |
| 18 Nov 2026 | RSS feeds were reported to have stopped. |
| 12 Jan 2027 | Access starts closing for apps that haven't registered on Reddit's Developer Platform. |
| Mar 2027 | Public API access closes for the apps that remain. |

These dates come from [redditapis.com](https://www.redditapis.com/blogs/reddit-data-api-october-31-cutoff-2026) and [FetchLayer](https://fetchlayer.dev/blog/reddit-api-closed-2026), which quote Reddit's posts in r/redditdev. Both sell Reddit data, and we couldn't open Reddit's own posts to confirm them.

**Does using your own account make scraping allowed?** No. [Reddit's User Agreement](https://ag.ny.gov/sites/default/files/social-media-policy-report/2026-q1q2-reddit-inc-policy-1.pdf) (effective 1 July 2026) says users may not "access, search, or collect data from the Services by any means (automated or otherwise) except as permitted in these Terms", and that "scraping the Services without Reddit's prior written consent is prohibited". Creating an account is how you agree to that. In [Meta v. Bright Data](https://techcrunch.com/2024/01/24/court-rules-in-favor-of-a-web-scraper-bright-data-which-meta-had-used-and-then-sued) (2024), a US court found that Meta's terms didn't cover scraping public pages while logged out, which is a reason to think logging in makes the position weaker.

### Inside Reddit

Reddit's own platform for apps, [Devvit](https://developers.reddit.com/docs), can still search Reddit and read posts and comments live. That's what the [Reddit version of Overheard](../reddit-app/README.md) uses. The facts here come from [Reddit's documentation on GitHub](https://github.com/reddit/devvit-docs), last changed on 22 December 2026. We couldn't open Reddit's Developer Terms, so read [those](https://www.redditinc.com/policies/developer-terms) before you publish an app.

| Reddit's rule for apps | What Overheard does |
| --- | --- |
| Use only the data the app needs | Reads posts and comments, never profiles. Usernames become codes on the server. |
| Never profile or track people | Counts people and never lists them |
| Remove what's deleted on Reddit | Stores no posts. Opening an old search reads Reddit again. |
| Never sell or pass on data, or train AI with it | No outside connections, and no bulk export. A report is a summary with short quotes and links. |
| Don't send people to a version outside Reddit | Nothing in the app mentions the website |
| Get the app reviewed before others use it | You can run your own copy in a private test subreddit without a review |

Reddit lists only a subreddit's newest 1,000 posts, and its search covers posts rather than comments.

### On this website

The website has no Reddit login and never uses your Reddit session. What it does use:

- **Your account export.** Reddit gives you a copy of your own data on request. Only your posts, comments and saved items are read.
- **Pages you save by hand** with your browser's Save command. The clause above is broad, so whether Reddit is happy with this is a judgement call that's yours to make.
- **[Arctic Shift](https://github.com/ArthurHeitmann/arctic_shift)**, an independent archive with a free public API. It says a couple of requests a second is fine, and Overheard stays under that. It stopped collecting new posts on [17 December 2026](https://think-pol.com/blogs/arctic-shift); its maintainer expects it to return but gives no date. On 24 December it answered every request with "Technical difficulties", including the examples in its own documentation. Another archivist removed his dumps in July 2026 [at Reddit's request](https://chatterapi.com/blog/pushshift-vs-pullpush-vs-arctic-shift), so this source may not last.

Posts that the archive marks as deleted later are skipped.

## YouTube

Comments come through the official [YouTube Data API](https://developers.google.com/youtube/v3) with a key you create. The [developer policies](https://developers.google.com/youtube/terms/developer-policies) shape how Overheard treats them:

- Stored data is deleted or refreshed within 30 days (III.E.4). Overheard deletes it when you open the app after that.
- Apps can't derive new metrics from the data (III.E.4.h). These comments can be read, searched and quoted, but they're left out of every count, chart and theme.
- Transcripts of other people's videos aren't available through the API. Copying one from the video's own transcript panel is.

YouTube's [terms](https://www.youtube.com/t/terms) forbid automated access and downloading outside the API. The web app does neither. The command-line tool's `youtube` command does both, and [says so](../cli/README.md).

## The others

| Source | Access | Limit |
| --- | --- | --- |
| [Bluesky](https://docs.bsky.app/docs/advanced-guides/rate-limits) | Public API, no key. Posts from people who ask not to be shown outside Bluesky are skipped, and so are posts labelled as adult. | The newest 100 posts for each search |
| [App Store](https://performance-partners.apple.com/search-api) | Apple's public search and review feeds, no key. We found no published limit or terms specific to the review feed. | About 20 searches a minute |
| [Hacker News search](https://hn.algolia.com/api) | Public API, no key | 1,000 results per search |
| [Stack Exchange](https://api.stackexchange.com/docs/throttle) | Public API, no key. Posts are licensed CC BY-SA, so credit them when you publish. | 300 requests a day |
| [Lemmy](https://join-lemmy.org/docs/contributors/04-api.html) | Public API, no key | Set by each server |
| [GitHub](https://docs.github.com/en/rest/search/search) | Public API, no key | 10 searches a minute, 60 other requests an hour |

## When an AI assistant does the asking

The [MCP server](../mcp/README.md) asks these services the same way the website does: from the person's own computer, at the same pace, and it says who it is. Overheard doesn't train anything. What it finds goes to the assistant the person chose, and whether that company keeps chats or learns from them is up to its own terms and the person's settings there.

- **Reddit:** only the volunteer archive, when it's up. The version inside Reddit has no way to pass posts to an outside assistant, because Reddit's rules for apps restrict that.
- **YouTube:** its developer policies don't mention AI (checked December 2026). They do forbid making new metrics from its data, so comments come back as quotes and are never counted.
- **Stack Exchange:** the company objects to its posts being used to train AI models. We couldn't open its API terms to check for more, so it's searched only when someone asks for it. Every answer comes with its link, for credit.
