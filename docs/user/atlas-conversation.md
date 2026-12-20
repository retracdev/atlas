# Your conversation with Atlas

Atlas has one conversation. Opening Atlas, from any browser or phone, takes you straight to it, and every message you send continues it. There are no threads or projects to create or pick.

## History

Everything you and Atlas say is saved on the server with its timestamp, along with attachments. The conversation survives browser refreshes, server restarts, and model changes. Scroll up to read older messages; Atlas loads them as you go, so a long history stays fast.

## What Atlas sees

Atlas does not reread the whole conversation for every message. Each message you send starts a fresh session with the model you picked, which receives:

- Atlas's instructions.
- The few most recent messages before yours (four by default).
- Your new message and its attachments.

Anything older is outside Atlas's view, even though it is still in your history. If you refer to something from further back, restate the details that matter. Atlas is told not to claim it remembers things it cannot see.

While Atlas is working on a message, its tool calls and their results stay in that session until it finishes, and a message you send to steer it joins the same session.

## Switching models

Pick a different model or reasoning effort in the composer at any time. The next message runs on it, in the same conversation, with the same recent messages.

## Settings

Atlas keeps its own files in the `atlas` folder inside the server's data directory (`~/.atlas/atlas` when you start the server with `--base-dir ~/.atlas`):

- `config.json` holds Atlas's settings. Create it to change a default; changes apply from your next message, without a restart.
- `workspace/` is the folder Atlas works in when it uses tools. It is not a code repository.

```json
{
  "contextWindowMessages": 4,
  "contextMessageMaxChars": 4000
}
```

- `contextWindowMessages` (0–50): how many earlier messages Atlas sees with each new one.
- `contextMessageMaxChars` (200–100000): longer messages in that window are shortened to this many characters. Your history keeps the full text.

If the file can't be read or a value is out of range, Atlas uses the defaults and the server log says why.
