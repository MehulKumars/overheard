# Overheard on the command line

```bash
pip install -r cli/requirements.txt
```

**Reddit posts and threads** from the Arctic Shift archive:

```bash
python cli/overheard.py arctic NoteTaking -q "handwriting" --after 2025-01-01 --limit 200
```

Add `--jsonl` to get a file you can drop into the web app instead of Markdown.

**A YouTube transcript**, with a screenshot at each scene change if you add `--with-frames`:

```bash
python cli/overheard.py youtube "https://www.youtube.com/watch?v=VIDEO_ID" --with-frames
```

**A video file you already have**, with an optional transcript. This one works offline:

```bash
python cli/overheard.py video webinar.mp4 -t webinar.srt
```

Frames need [ffmpeg](https://ffmpeg.org). Everything is written to `research/` unless you pass `-o`. Run any command with `--help` for the rest of the options.

> **About the `youtube` command.** It reads transcripts through an undocumented interface and downloads video with yt-dlp. YouTube's terms forbid automated access and downloading without permission, whichever account you use. Keep it to videos you own or have permission to use. For anything else, copy the transcript from the video's page and paste it into the web app.

## Changed since version 1

- The `reddit` command is retired. It read Reddit's public `.json` pages, which have returned errors since May 2026.
- `arctic` follows pages past the first 100 posts. It used to stop there.
- A good reply under a downvoted comment is kept. The whole branch used to disappear.
- Saved replies expire after a day (`--max-age`). They used to be reused forever, so "newest" never changed.
- Two scene changes in the same second no longer overwrite each other, and the opening frame is always saved.
- Transcripts are joined into paragraphs. One timestamp per caption line used several times more tokens.
- Transcripts fall back to whatever language the video has, and `/live/`, `music.youtube.com` and bare video ids are understood.
- Post text is quoted, so a heading inside a post can't break up the document, and hidden characters are removed.
- Failures end with a sentence about what to do, not a stack trace.
