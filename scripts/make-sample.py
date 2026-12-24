#!/usr/bin/env python3
"""Write site/data/sample.jsonl: invented posts about three made-up note apps.

Nothing here was said by a real person, and Quillo, Notewell and Inkbase don't exist.
"""
import json, datetime, pathlib

F, S, D = "Example notes forum", "Example student board", "Example developer chat"
# (days ago, community, title, body, score, [(person, score, text, reply-to index or None)])
T = [
 (12, F, "Quillo raised the price again. $14 a month for notes?", "Third price increase in two years. I pay for the student plan and it still went from $8 to $14 a month. I love the editor, but this is way too expensive for what is basically text files. Is there a cheaper alternative that imports Quillo notebooks?", 412, [
   ("mara", 188, "Cancelled mine last night. I switched from Quillo to Inkbase and the import kept all of my folders. Only thing missing is handwriting.", None),
   ("teo", 96, "I'd gladly pay a one time price. It's the subscription model I can't justify.", None),
   ("jun", 41, "Same here. A lifetime license would have kept me.", 1),
   ("oksana", 73, "To be fair the mobile app is still the best thing on Android. Nothing else comes close.", None),
   ("bram", 22, "The student plan used to be free. Feels like a money grab.", None)]),
 (26, F, "Offline mode in Quillo is broken since the update", "Opened my notes on a flight and got a blank page. Offline mode worked perfectly last month. Now it keeps asking me to log in, and I lost my notes from the whole morning. This is a deal breaker.", 260, [
   ("lena", 120, "Happened to me during an exam. Data loss is the one thing a notes app can't do.", None),
   ("teo", 54, "My workaround is exporting everything to PDF before I travel. Ridiculous that I have to do that.", None),
   ("ravi", 38, "Support told me to clear the cache, which deleted my notes for good.", 0),
   ("ines", 17, "Does offline mode work for anyone on iPad?", None)]),
 (33, D, "Any notes app with a real API?", "I'm looking for something with an API or at least a command line. I ended up writing a script that scrapes the Quillo web app every night, and it breaks every time they ship an update.", 145, [
   ("nils", 88, "Inkbase stores plain text files, so your API is the file system. Never looked back.", None),
   ("ravi", 31, "I built a little plugin for Notewell that does this. Hacky solution but it works.", None),
   ("aiko", 19, "+1 for plain text files. Every export button I've trusted has let me down.", 0)]),
 (41, S, "Notewell or Quillo for lectures?", "First year med student. I need handwriting on a tablet, audio recording, and something that won't crash. Which one should I get?", 98, [
   ("oksana", 67, "Notewell for handwriting. Audio recording is synced to what you write, which is a game changer for lectures.", None),
   ("pia", 35, "Notewell keeps crashing on long recordings though. I split mine every 30 minutes.", None),
   ("mara", 12, "Quillo has no handwriting at all, so that settles it.", None)]),
 (48, F, "Is there a way to share one folder without sharing everything?", "I want to give my co-author one folder in Quillo. The only option is inviting them to the whole workspace, which costs another seat. Am I missing something?", 77, [
   ("bram", 45, "Nope. Shared folders have been the top feature request for three years.", None),
   ("dana", 28, "I just export the folder and email it every Friday. Manually. In this decade.", None)]),
 (55, D, "Inkbase sync finally feels solid", "Used to hate the sync conflicts, but the last two versions just work. Three laptops and a phone, zero conflicts in a month. Kudos to the team.", 133, [
   ("nils", 52, "Agreed, super solid now. Setting up sync is still a pain in the neck for non technical people.", None),
   ("lena", 21, "How do you set it up on iPhone? The docs lost me at step two.", None)]),
 (63, F, "What do you wish your notes app did?", "Curious what everyone is missing. I'll start: I wish it could find things I wrote in photos.", 201, [
   ("dana", 90, "Shared folders. Please.", None),
   ("teo", 66, "I wish offline mode was the default and not a paid feature.", None),
   ("aiko", 58, "Search that understands what I meant. Half the time I can't find a note I wrote yesterday.", None),
   ("jun", 25, "Would love a proper calendar view for daily notes.", None),
   ("ines", 24, "Handwriting that turns into text without leaving the page.", None)]),
 (72, S, "Quillo student discount gone?", "The student plan page just redirects to the normal pricing. Did they remove it? I can't afford $14 a month on a student budget.", 119, [
   ("pia", 60, "They removed it in the last price increase. I moved back to Notewell because of it.", None),
   ("omar", 27, "Email support and ask. They gave me six months free.", None)]),
 (80, D, "Moved 9 years of notes out of Quillo, here's how", "Quillo exports a proprietary format, so I wrote a small script that turns it into Markdown. Took me hours to get the attachments right. Sharing it in case someone else is thinking about leaving.", 302, [
   ("nils", 77, "This is a lifesaver. Worked perfectly on 4,000 notes.", None),
   ("bram", 48, "Vendor lock in is why I refuse to use Quillo. Your notes should be plain text files.", None),
   ("ravi", 15, "Can anyone confirm it keeps the created dates?", None)]),
 (95, F, "Notewell review after one year", "The handwriting is fantastic and the search is terrible. It can't find words inside my own handwriting, which is the whole point. $30 once, no subscription, so I can't complain about the price.", 164, [
   ("oksana", 49, "One time purchase is why I recommend it to everyone.", None),
   ("mara", 23, "Search is my biggest gripe too. I tag everything by hand now.", None),
   ("omar", 9, "Is the Windows version any good?", None)]),
 (110, S, "How do you organise notes for three subjects?", "Folders, tags, or one giant page? I'm drowning.", 45, [
   ("lena", 33, "One folder per subject and daily notes for everything else. Don't overthink it.", None),
   ("jun", 14, "Tags. Folders force you to decide too early.", None)]),
 (124, D, "Inkbase plugins are great until they aren't", "Every update breaks at least one plugin. I love how flexible it is, but I spend hours fixing my setup when I should be writing.", 140, [
   ("aiko", 61, "I uninstalled all of my plugins and I'm happier. The core app is enough.", None),
   ("ravi", 34, "The learning curve is brutal. I tried to get my dad on it and gave up after an hour.", None),
   ("nils", 18, "Pin the plugin versions. That's the fix for me.", None)]),
 (139, F, "Switching from Notewell to Inkbase, worth it?", "I mostly type now, so handwriting matters less. Worried about the learning curve.", 58, [
   ("bram", 40, "Worth it if you type. The learning curve is real for a week, then it's the best tool I've used.", None),
   ("oksana", 11, "I tried and came back to Notewell. Too many settings.", None)]),
 (152, S, "Audio recording saved my semester", "I missed half of what the professor said because of my hearing. Notewell's audio recording lets me tap a word and hear that moment. Absolutely love it.", 230, [
   ("pia", 44, "Same. I can't live without it now.", None),
   ("ines", 12, "Does it work with bluetooth microphones?", None)]),
 (170, F, "Quillo search is embarrassingly slow", "Around 6,000 notes and every search takes ten seconds. Why is it this slow in a paid app?", 88, [
   ("dana", 30, "It was so frustrating that I keep a spreadsheet of where things are.", None),
   ("teo", 13, "Works fine for me with 500 notes, so it's probably the size.", None)]),
 (188, D, "Encryption: who actually does it properly?", "I don't want a company reading my journal. Which of these encrypts notes before they leave the laptop?", 121, [
   ("nils", 59, "Inkbase does if you turn it on. Quillo only encrypts in transit.", None),
   ("aiko", 26, "Is there any independent audit? I'd pay extra for that.", None)]),
 (205, F, "The Quillo editor is still the nicest", "Say what you like about the company, writing in it is a joy. Fast, clean, and the keyboard shortcuts make sense.", 97, [
   ("mara", 25, "Agree. If the price was fair I would never leave.", None),
   ("jun", 10, "The mobile app is really well done too.", None)]),
 (221, S, "Lost a whole essay in Notewell", "It crashed and reopened with yesterday's version. No version history at all. I'm so tired of this.", 105, [
   ("lena", 47, "No version history in a notes app is wild. Export to PDF every night, that's what I do.", None),
   ("omar", 8, "Check the backups folder, mine was hiding there.", None)]),
 (240, D, "Self hosting your notes", "Has anyone set up their own sync server for Inkbase? I'd rather not pay for sync when I have a server at home.", 76, [
   ("ravi", 37, "Yes, took me an evening. Works great, and it's free apart from the electricity.", None),
   ("dana", 6, "Wish there was a one click version for the rest of us.", None)]),
 (262, F, "Do you pay for notes?", "Trying to understand what people think is fair. I'd pay $5 a month, not more.", 134, [
   ("teo", 72, "$30 once for Notewell, and it felt like good value.", None),
   ("bram", 39, "Nothing. Plain text files are free.", None),
   ("oksana", 20, "I paid for Quillo for four years, and it was worth every penny until the price increase.", None)]),
 (290, S, "Daily notes changed how I study", "I write one page a day and link everything else to it. Such a simple habit, and I finally remember things.", 111, [
   ("jun", 29, "Is there a template you use for daily notes?", None),
   ("pia", 7, "Started this last week. So glad I did.", None)]),
 (318, D, "Quillo desktop app uses 2 GB of memory", "It's a text editor. Why does it need two gigabytes? My laptop fan sounds like a hair dryer.", 156, [
   ("aiko", 64, "Bloated is the word. I use it in the browser instead.", None),
   ("nils", 28, "Inkbase sits at 300 MB with 5,000 notes for comparison.", None)]),
 (345, F, "Handwriting to text: who does it best?", "I take notes with a stylus and want to search them later.", 52, [
   ("oksana", 36, "Nobody does it well. Notewell is the closest.", None),
   ("ines", 9, "I take a photo and paste it into another app. Clunky but it works.", None)]),
 (380, S, "Free notes app for a school with no budget?", "Thirty kids, old laptops, no accounts allowed. Does something like that exist?", 83, [
   ("bram", 42, "Inkbase. No account needed, and it runs offline.", None),
   ("lena", 13, "Paper. Only half joking.", None)]),
]
END = datetime.datetime(2026, 12, 20, 9, tzinfo=datetime.timezone.utc)
people, out = {}, []
def voice(n): return people.setdefault(n, 1000 + len(people) * 7919)
for i, (ago, com, title, body, score, replies) in enumerate(T):
    t0 = int((END - datetime.timedelta(days=ago, hours=(i * 5) % 11)).timestamp())
    root = f"sample:{i+1}"
    out.append(dict(id=root, src="file", kind="post", community=com, voice=voice(f"op{i}"), title=title, body=body, score=score, replies=len(replies), created=t0, thread=root))
    for j, (who, sc, text, to) in enumerate(replies):
        out.append(dict(id=f"{root}/{j+1}", src="file", kind="comment", community=com, voice=voice(who), body=text, score=sc, created=t0 + 3600 * (j * 3 + 1), parent=root if to is None else f"{root}/{to+1}", thread=root, context=title))
p = pathlib.Path(__file__).resolve().parent.parent / "site/data/sample.jsonl"
p.write_text("".join(json.dumps(d, ensure_ascii=False) + "\n" for d in out), encoding="utf-8")
print(len(out), "items from", len(people), "invented people")
