# AgentMail

Atlas's own email address, through [AgentMail](https://agentmail.to). The user connects it in **Settings → Connectors**; there is nothing to put in an `.env` file.

This folder only describes the actions to the model. The inbox, the key, trusted contacts and the rules about who may be written to live in the server (`apps/server/src/atlas/agentmail/`), and the tool reaches them through the `mail` capability. Incoming email is handled by Autonomy (`apps/server/src/atlas/autonomy/`), not by this tool.

See `tool.ts` for the actions. While no inbox is connected, they answer that the user has to connect one.

Sending never depends on the model's judgment. When the user has not trusted the recipient, or an email-started turn wants to write about money, agreements or something private, nothing is sent: the user gets a card with the exact text, and the model is told so.

Why the pieces are split this way: [18_atlas.md](../../docs/internals/18_atlas.md#autonomy).
