# Privacy

Last updated 27 December 2026

Overheard is a set of files your browser downloads and runs. It has no server of its own, no accounts, no analytics, no advertising and no cookies. The people who make it can't see what you collect.

## What's stored, and where

Your searches, settings and YouTube API key are kept in this browser's storage on this device. Clearing the site's data removes them, and so does “Delete everything” in Settings.

Usernames are replaced with codes as posts arrive. The codes let Overheard count how many different people said something. They can't be turned back into names from inside the app, and they're left out of everything you export. Links to the original posts are kept, and those pages do show who wrote them.

## What's sent, and to whom

When you search, your browser sends your words directly to the platforms you've switched on: Arctic Shift (for Reddit), YouTube, Bluesky, Hacker News search (run by Algolia), Apple's App Store, Lemmy, Stack Exchange or GitHub. Opening a post may ask the same platform for the rest of its replies. As with any website you visit, they can see your IP address. Their own privacy policies apply. With Reddit switched on, opening the app asks Arctic Shift whether it's working, and typing a subreddit's name asks it for suggestions.

If you ask it to fill in saved posts from a Reddit export, it sends the ids of those posts to Arctic Shift, and nothing else from the export.

Files, transcripts and videos you add are never sent anywhere. The app carries a list of the only addresses it may contact, and your browser blocks everything else. You can read that list at the top of the app page's source.

## The version inside Reddit

This one runs on Reddit's servers, as an app you install in a subreddit. What you search for goes to Reddit and nowhere else: the app has no other connections. Usernames become codes before posts reach your screen. Your browser remembers your searches but not the posts, which are read from Reddit again each time, so anything deleted there disappears here too. [Reddit's privacy policy](https://www.reddit.com/policies/privacy-policy) applies to what Reddit itself records.

## With an AI assistant

Overheard's MCP server runs on your own computer, as part of the AI app you add it to. It asks the platforms directly, keeps what it finds in memory until you close that app, and writes nothing to disk. What it finds is handed to your assistant, so the company behind that assistant receives it, along with what you ask. Usernames are left out. If you add a YouTube key, it's sent only to Google.

## YouTube

The YouTube source uses YouTube API Services with a key you create. By using it you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms). The [Google Privacy Policy](https://policies.google.com/privacy) explains what Google does with your requests. Overheard reads public video details and public comments, stores them only in your browser, and deletes them within 30 days unless you refresh them. It never asks for access to your Google account.

## Hosting

The site is served by GitHub Pages, which logs visitors' IP addresses for security. See the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## If your words are in someone's search

Overheard holds no copy of anyone's posts, so there's nothing here to remove. To take your Reddit posts out of the archive it searches, use the removal form linked from [Arctic Shift's page](https://github.com/ArthurHeitmann/arctic_shift). Posts marked as deleted at the source are skipped.

## Questions

Open an issue on [GitHub](https://github.com/MehulKumars/overheard/issues).
