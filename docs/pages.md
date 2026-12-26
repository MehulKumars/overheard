# Every page

What each screen is for, how you get to it, and which file draws it.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/pages-dark.webp">
  <img src="img/pages.webp" alt="A map of nine screens. The front page leads to Search, which leads to Posts. Search also opens Whole subreddits and Open files. Posts leads to the Overview and the Report. Open files leads to Video into notes.">
</picture>
</p>

| Page | Address | Drawn by |
| --- | --- | --- |
| [Front page](#front-page) | `/` | [`site/index.html`](../site/index.html) |
| [Search](#search) | `/app/` | [`views/home.js`](../site/js/views/home.js) |
| [Whole subreddits](#whole-subreddits) | `/app/`, after "Get whole subreddits" | [`views/home.js`](../site/js/views/home.js) |
| [Open files](#open-files) | A box over any screen | [`files.js`](../site/js/files.js) |
| [Posts](#posts) | `/app/#/results` | [`views/results.js`](../site/js/views/results.js) and [`views/reader.js`](../site/js/views/reader.js) |
| [Overview](#overview) | `/app/#/results/overview` | [`views/overview.js`](../site/js/views/overview.js) |
| [Report](#report) | `/app/#/report` | [`views/report.js`](../site/js/views/report.js) |
| [Video into notes](#video-into-notes) | `/app/#/video` | [`views/video.js`](../site/js/views/video.js) |
| [Settings](#settings) | `/app/#/settings` | [`views/settings.js`](../site/js/views/settings.js) |
| Example | `/app/#/sample` | Posts, filled with invented ones |
| Privacy | `/privacy.html` | [`site/privacy.html`](../site/privacy.html) |

A link can fill in a search without starting it: `/app/#/?q=handshake%20ai`.

Everything in these pictures is invented, including the apps.

## Front page

Says what Overheard is and lets you start a search straight away.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-front-dark.webp">
  <img src="img/screen-front.webp" alt="The front page: a headline, a search box and a picture of the app" width="720">
</picture>
</p>

## Search

One box. As you type, it finds subreddits named after your words and ticks the obvious ones. Choose platforms and how far back to look. Everything else is under **More options**.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-search-dark.webp">
  <img src="img/screen-search.webp" alt="The search screen with the word quillo typed in, platforms to choose from, and three subreddits it found" width="720">
</picture>
</p>

## Whole subreddits

Gets every post and every reply between two dates, up to 100,000 at a time. Lemmy communities work too, such as `technology@lemmy.world`.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-whole-dark.webp">
  <img src="img/screen-whole.webp" alt="A box for the name of a subreddit, with a period to choose" width="720">
</picture>
</p>

## Open files

Takes saved Reddit threads, your Reddit account export, archive dumps, spreadsheets and transcripts. You can also drop files anywhere on the page.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-files-dark.webp">
  <img src="img/screen-files.webp" alt="A box explaining which files can be opened" width="720">
</picture>
</p>

## Posts

The list is on the left, newest first, and one conversation is on the right with replies nested. Filters are above the list. **Keep** saves a quote for your report.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-posts-dark.webp">
  <img src="img/screen-posts.webp" alt="A list of posts on the left, and on the right one conversation with its replies" width="720">
</picture>
</p>

On a phone, the list and the conversation are separate screens.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-phone-dark.webp">
  <img src="img/screen-phone.webp" alt="The list of posts on a phone" width="260">
</picture>
</p>

## Overview

What people complain about, ask for and praise, each with a quote and a count of people. Below that: when they said it, what keeps coming up, and where it came from. Click anything to narrow the list.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-overview-dark.webp">
  <img src="img/screen-overview.webp" alt="The overview, with counts of people for each kind of statement and a highlighted quote beside each" width="720">
</picture>
</p>

## Report

Quotes grouped by kind, each numbered and linked to its source. Copy, download or print it, or add instructions for an AI tool.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-report-dark.webp">
  <img src="img/screen-report.webp" alt="A report with numbered quotes, and buttons to copy, download and print it" width="720">
</picture>
</p>

## Video into notes

Takes a picture each time the screen changes in a recording and puts it beside what was said. The video never leaves your computer.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-video-dark.webp">
  <img src="img/screen-video.webp" alt="A form for a video file and its transcript" width="720">
</picture>
</p>

## Settings

Checks whether each platform is answering, holds your YouTube key, sets the colours, and deletes everything saved.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/screen-settings-dark.webp">
  <img src="img/screen-settings.webp" alt="The list of platforms, with a button to check they are answering" width="720">
</picture>
</p>

## Changing the pictures

`node scripts/diagrams.mjs` opens the real app, takes every picture again in light and dark, and redraws the diagrams.
