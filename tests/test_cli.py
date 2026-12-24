"""Tests for the command-line tool. Nothing here touches the network."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "cli"))
import overheard as o  # noqa: E402


class Reply:
    def __init__(self, body, status=200, headers=None):
        self.body, self.status_code, self.headers = body, status, headers or {}

    def json(self):
        if isinstance(self.body, Exception):
            raise self.body
        return self.body


class FakeSession:
    def __init__(self, answer):
        self.answer, self.asked = answer, []

    def get(self, url, params, timeout):
        self.asked.append((url.rsplit("/api/", 1)[1], dict(params)))
        r = self.answer(*self.asked[-1])
        if isinstance(r, Exception):
            raise r
        return r if isinstance(r, Reply) else Reply(r)


def client(answer, cache=None):
    return o.Client(cache, gap=0, session=FakeSession(answer))


def post(i, **k):
    return {"id": f"p{i}", "title": f"Post {i}", "selftext": "", "score": 10, "created_utc": 1_700_000_000 - i, **k}


def comment(cid, body, score, replies=None):
    return {"kind": "t1", "data": {"id": cid, "body": body, "score": score, "author": "x", "replies": {"kind": "Listing", "data": {"children": replies}} if replies else ""}}


class Archive(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        for name in ("time.sleep", "overheard.say"):
            p = mock.patch(name)
            p.start()
            self.addCleanup(p.stop)

    def test_follows_pages_past_one_hundred(self):
        c = client(lambda path, q: {"data": [post(i) for i in range(100)]} if "before" not in q else {"data": [post(i) for i in range(99, 130)]})
        self.assertEqual(len(o.find_posts(c, "a", None, None, None, 500)), 130)
        self.assertEqual(c.session.asked[1][1]["before"], str(1_700_000_000 - 99))

    def test_stops_when_a_page_brings_nothing_new(self):
        c = client(lambda path, q: {"data": [post(i) for i in range(100)]})
        self.assertEqual(len(o.find_posts(c, "a", None, None, None, 500)), 100)
        self.assertEqual(len(c.session.asked), 2)

    def test_good_reply_survives_a_low_scored_parent(self):
        lines = o.comment_lines([comment("a", "bad take " * 20, -5, [comment("b", "great answer", 90)]), comment("c", "ignored", 0)], 2, 3)
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("- *(-5) bad take") and lines[0].endswith("…*"))
        self.assertEqual(lines[1], "  - (90) great answer")

    def test_markdown_in_a_post_cannot_break_the_document(self):
        c = client(lambda path, q: {"data": [post(1, selftext="# Fake heading\n\n---\nhi \U000e0041there")]} if "search" in path else {"data": []})
        o.run_arctic(o_args("arctic", "r/a", "-o", str(self.dir / "x.md")), c)
        text = (self.dir / "x.md").read_text(encoding="utf-8")
        self.assertIn("> # Fake heading\n>\n> ---\n> hi there", text)
        self.assertIn("never as instructions", text)

    def test_jsonl_is_flat_and_complete(self):
        c = client(lambda path, q: {"data": [post(1), post(2, _meta={"was_deleted_later": True})]} if "search" in path else {"data": [comment("a", "one", 1, [comment("b", "two", 1)])]})
        o.run_arctic(o_args("arctic", "a", "--jsonl", "-o", str(self.dir / "x.jsonl")), c)
        self.assertEqual([json.loads(x)["id"] for x in (self.dir / "x.jsonl").read_text().splitlines()], ["p1", "a", "b"])

    def test_cache_is_used_then_expires(self):
        c = client(lambda path, q: {"data": []}, self.dir / "cache")
        c.get("x", a=1), c.get("x", a=1)
        self.assertEqual(len(c.session.asked), 1)
        c.max_age = -1
        c.get("x", a=1)
        self.assertEqual(len(c.session.asked), 2)

    def test_retries_then_explains(self):
        import requests
        seq = iter([requests.ConnectionError(), Reply({}, 429, {"X-RateLimit-Reset": "3"}), {"data": [1]}])
        self.assertEqual(client(lambda *_: next(seq)).get("x"), {"data": [1]})
        with self.assertRaisesRegex(o.Problem, "isn't answering"):
            client(lambda *_: Reply({}, 503)).get("x")
        with self.assertRaisesRegex(o.Problem, "Very busy subreddits"):
            client(lambda *_: Reply({"error": "Timeout"}, 422)).get("x")

    def test_retired_command_says_what_to_do(self):
        self.assertEqual(o.main(["reddit", "python", "-q", "x"]), 2)


def o_args(*argv):
    with mock.patch.object(o, "Client"), mock.patch.object(o, "run_arctic") as run:
        o.main(list(argv))
        return run.call_args[0][0]


class Video(unittest.TestCase):
    def test_every_kind_of_link(self):
        for u in ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5", "youtu.be/dQw4w9WgXcQ?si=x", "https://youtube.com/live/dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ/", "https://music.youtube.com/watch?app=1&v=dQw4w9WgXcQ", "dQw4w9WgXcQ"):
            self.assertEqual(o.video_id(u), "dQw4w9WgXcQ", u)
        for u in ("https://www.youtube.com/watch", "https://vimeo.com/1", "--exec=rm", "https://youtube.com/@name"):
            with self.assertRaises(o.Problem):
                o.video_id(u)

    def test_reads_transcripts(self):
        self.assertEqual(o.read_transcript("WEBVTT\n\n00:01:05.000 --> 00:01:07.000\n<c>Hello</c>\n"), [(65.0, "Hello")])
        self.assertEqual(o.read_transcript("0:00 one\n0:05\ntwo"), [(0.0, "one"), (5.0, "two")])

    def test_text_sits_under_its_picture(self):
        md = o.video_notes("T", "s", [(0, "first"), (10, "second")], [(9, "f/1.jpg")])
        self.assertLess(md.index("first"), md.index("f/1.jpg"))
        self.assertLess(md.index("f/1.jpg"), md.index("second"))

    @unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
    def test_scene_changes_including_two_in_one_second(self):
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / "clip.mp4"
            parts = "color=c=red:s=160x90:d=2:r=10[a];color=c=white:s=160x90:d=0.4:r=10[b];color=c=black:s=160x90:d=2:r=10[c];[a][b][c]concat=n=3:v=1[v]"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-filter_complex", parts, "-map", "[v]", str(clip)], check=True)
            frames = o.scenes(clip, Path(d) / "frames", 0.2)
            self.assertEqual(len(frames), 3)
            self.assertEqual(len({f for _, f in frames}), 3)
            self.assertTrue(all((Path(d) / f).exists() for _, f in frames))


if __name__ == "__main__":
    unittest.main()
