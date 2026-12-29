# Your conversation with Atlas

Atlas has one conversation. Opening Atlas, from any browser or phone, takes you straight to it, and every message you send continues it. There are no threads or projects to create or pick, and it cannot be forked.

## What Atlas is doing

Atlas's name sits at the top of the conversation. While it works, its mark spins and a line under the name says what it is doing, such as "Searching the web for flight prices". Three moving dots in the conversation mean a reply is on its way. When the line says "Waiting for you", Atlas needs an answer or an approval before it can go on.

## Sending messages while Atlas works

Keep typing whenever you like. A message you send while Atlas is working reaches it between steps: it sees the message, keeps going, and works it in or answers you on the way. It only changes course if you ask it to. Until Atlas has seen a message, it says "Not read yet". To end the work entirely, use Stop.

With Claude and Codex models Atlas reads new messages mid-task. Other providers cannot, so there Atlas reads them as soon as it finishes.

## Reactions

Atlas can put an emoji on your message, on its own or together with a reply. You can react to anything Atlas says: hover over the message (or look below it on a phone), choose the smiley, and pick an emoji. The plus button shows every emoji, with search. Pick the same one again to remove it. Atlas sees your reaction, but it does not stop its work or start a new reply because of it.

## Sources

When Atlas uses the web to answer, a **Sources** line under the answer shows the websites it used and how many pages. Tap it to see each page's title, site, and, when known, its date and a short excerpt, and to open it. Sources stay with the answer. Answers from before this feature don't have them.

## History

Everything you and Atlas say is saved on the server with its timestamp, along with attachments. The conversation survives browser refreshes, server restarts, and model changes. Scroll up to read older messages; Atlas loads them as you go, so a long history stays fast.

## What Atlas sees

Atlas does not reread the whole conversation for every message. Each message you send starts a fresh session with the model you picked, which receives:

- Atlas's instructions and the list of its tools.
- Its core memories, and a few others that match your message (see [Memory](#memory)).
- The few most recent messages before yours (four by default).
- Your new message and its attachments.

Anything older is outside Atlas's immediate view, even though it is still in your history. Atlas can look it up with its History tool when you refer to something from further back, and it is told not to claim it remembers things it has not looked up.

While Atlas is working on a message, its tool calls and their results stay in that session until it finishes, and a message you send meanwhile joins the same session.

## Tools

Atlas has tools it uses on its own when they help. Each use appears in the conversation as the tool's icon and name, the action ("Memory · Save"), and whether it is running, done, failed or cancelled. Tap one to see exactly what Atlas sent and what came back. When Atlas uses the same tool several times in a row with the same outcome, those uses stack into one row with a count on the icon; a failed one always gets its own row. Tap the stack to see each use.

### Web

Atlas searches the web and opens pages with whatever the model you picked offers, so there is no separate search service to set up. Tap a use to see what it searched for or opened. A model without web access can't use it.

### Code

When Atlas reads, writes or searches files, or runs a command, it shows as Code, with what it did: Read, Search, Write, Edit or Execute. Tap a use to see the file or command and what came back. With [Fusion](#fusion) on, writing or running code needs Advanced Work.

### Browser

Atlas has a browser of its own for sites it has to use rather than read: filling in a form, comparing options, or working in an account you are signed in to. It runs on the computer Atlas runs on, separate from your own browser.

- **Watch.** Choose **Show browser** at the top of the conversation, or **Watch** on a browser step. Closing the panel doesn't stop Atlas, and you can open the browser any time to use it yourself.
- **Take control.** You click and type in the page, and Atlas waits. It can't see the page until you choose **Return control to Atlas**, so this is how to sign in: never send Atlas a password in the conversation. Atlas asks when it needs you, for a sign-in, a code, a CAPTCHA, a payment or a file.
- **Approve.** Before Atlas buys, sends, publishes, agrees to, deletes or changes something important, it shows you exactly what and where, and waits for **Allow once**. If the page changes in between, it asks again.
- **Stop** ends what Atlas is doing in the browser until your next message.

Tabs and sign-ins are kept when you close Atlas and when the server restarts. To sign out everywhere, use **Settings → About → View Legacy Settings**, then **Browser → Atlas Browser data**. To keep Atlas from using the browser, turn off **Agent browser access** there.

Websites can contain text meant to mislead an assistant. Atlas is told to ignore it, and the approvals above don't depend on Atlas noticing, but stay signed in only where you are comfortable with that.

The browser needs a [one-time setup](./install.md#browser) on most Linux machines.

### Memory

Atlas keeps long-term notes about you and your world: preferences, people, projects, decisions, routines, standing instructions. It saves things that are likely to matter later, checks its memory before answering questions that depend on it, and corrects memories when you tell it something changed. Ask it to remember something and it will; ask it to forget something and it deletes that memory (your conversation history still has the messages).

Some things Atlas should know at all times, such as your name, an allergy, or how you like your answers. Those are **core memories**: they are always in front of Atlas, so it never has to look them up. Atlas decides what belongs there and changes it over time, and you can ask it to add or remove one.

Memories are plain Markdown files in `~/.atlas/atlas/tools/memory/`, one per memory, grouped by category. You can read, edit or back them up; Atlas picks up edits on its next use. Atlas avoids saving passwords and similar secrets, but do not ask it to remember them.

### History

Atlas can search the whole conversation and read earlier messages in full, so it can find what you discussed weeks ago even though it only sees the last few messages by default.

It also knows which model answered each message, so you can ask for statistics: which model you use most, how long each one worked, or how often [Fusion](#fusion) switched and when.

### Changelog

Ask "What's new in Atlas?" and Atlas tells you what changed in the version you are running, or in earlier ones.

### AgentMail

Atlas can have an email address of its own, to write to people and to be written to. It uses [AgentMail](https://agentmail.to).

1. Create an API key in the [AgentMail console](https://console.agentmail.to).
2. In Atlas, open **Settings → Connectors**, choose **AgentMail**, and paste the key.
3. Pick an address, and choose **Connect**.

Then ask Atlas to email someone, or to look something up in its inbox. When an email comes in, [Autonomy](#autonomy) takes care of it. The key stays on the computer Atlas runs on, and Atlas's models never see it. To stop, choose AgentMail again and disconnect.

### Sports

Ask about scores, schedules, standings, team records, or how two teams have done against each other, in football, basketball, baseball, hockey, and soccer. When you ask about one game, Atlas shows its score on a card above the answer. A card shows the game as it was when you asked; ask again for a newer score. Times are always Denver time.

Sports needs an [API-Sports](https://api-sports.io) key, set as `API_SPORTS_KEY` ([Keys for tools](./install.md#keys-for-tools)). Their free plan covers games from about yesterday to tomorrow and the history between two teams, but not this season's standings, records, or full schedules. Atlas looks those up on the web instead.

## Switching models

Pick a different model or reasoning effort in the composer at any time. The next message runs on it, in the same conversation, with the same recent messages.

## Fusion

Fusion picks the model for you: a fast one while you chat, a more capable one when there is work to do. Turn it on in **Settings → Fusion**. It then appears first in the model picker, and is selected.

There are three modes, each with its own model:

- **Chatting** for conversation, quick questions and lookups.
- **Moderate Work** for tasks with several steps, documents, and work on websites. Atlas needs at least this mode to use its [Browser](#browser).
- **Advanced Work** for in-depth research, long problems, and anything that writes or runs code. The other modes only run basic commands, such as listing a folder.

With **Auto**, Atlas decides. When a message needs a more capable mode, it switches right away and that mode answers you. When you are only chatting again, it goes back for your next message, and it also starts over in Chatting after 30 minutes without messages. Each switch shows in the conversation. To stay in one mode, choose it next to Fusion in the model picker; Atlas then can't leave it, and tells you when a request needs another.

In **Settings → Fusion** you can choose the model for each mode, and set **Mode switching** to **Manual** to have Atlas ask before it moves to a more capable mode. If a mode's model isn't available, Fusion uses the model of the closest mode. To use one model without modes, pick it in the model picker as usual.

## Autonomy

Autonomy lets Atlas do things without a message from you. For now it reacts to emails sent to Atlas's [AgentMail](#agentmail) address, and it works whether or not Atlas is open somewhere.

When an email arrives, it shows in the conversation as **Autonomy · Incoming email**, with what Atlas did and a summary. If Atlas needs you, there is a card where you can change the answer, send it, or leave the email alone. **Settings → Autonomy** has a list of everything Atlas did, and lets you pause it, choose what you hear about, and limit how many emails Atlas handles in a day.

### Trusted contacts

In **Settings → Connectors** you choose who Atlas may answer:

- **Full**: Atlas does what they ask, as if you had asked. Best for yourself.
- **Medium**: Atlas answers simple questions and follow-ups on its own, and asks you about the rest.
- Everyone else: Atlas may prepare an answer, but you decide. You can reply once, or add them to your contacts from the card.

Notes on a contact help Atlas know who they are. Atlas doesn't share them.

Trusting someone has limits that Atlas can't be talked out of. It always asks you before an email about money, an agreement or private information goes out. It also asks when it can't confirm that an email really comes from the address it shows, or when the email hides text you wouldn't see.

If you turn trusted contacts off, everyone who writes gets the permission you pick there. The limits above still apply.

## Appearance

**Settings → Appearance** sets light, dark or automatic, and Atlas's color. The color changes the logo, the buttons and your messages. Your choice applies on every device you use Atlas from.

## Settings

Atlas keeps its own files in the `atlas` folder inside the server's data directory (`~/.atlas/atlas` when you start the server with `--base-dir ~/.atlas`):

- `config.json` holds Atlas's settings. Create it to change a default; changes apply from your next message, without a restart.
- `workspace/` is the folder Atlas works in when it uses tools. It is not a code repository.
- `tools/` holds each tool's data, such as Memory's files.

```json
{
  "contextWindowMessages": 4,
  "contextMessageMaxChars": 4000,
  "toolContextMaxChars": 1500,
  "disabledTools": []
}
```

- `contextWindowMessages` (0–50): how many earlier messages Atlas sees with each new one.
- `contextMessageMaxChars` (200–100000): longer messages in that window are shortened to this many characters. Your history keeps the full text.
- `toolContextMaxChars` (0–8000): the most text tools may add in front of each message, such as matching memories. `0` turns it off.
- `disabledTools`: tool ids to switch off, for example `["history"]`. This one needs a server restart. Listing `web` only hides it; the model keeps its own web access.

Tools that connect to other services read their keys and addresses from the server's environment variables; see [Keys for tools](./install.md#keys-for-tools).

If the file can't be read or a value is out of range, Atlas uses the defaults and the server log says why.
