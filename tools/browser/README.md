# Browser

A real Chromium that Atlas operates and the user can watch or take over. The reference implementation for a tool backed by a service of the server: this folder holds only the actions the model sees. The work happens in [`apps/server/src/atlas/browser`](../../apps/server/src/atlas/browser), reached through the `browser` capability.

Use Web to find and read public information. Use Browser when a site has to be operated, or needs an account the user signed in to. The system prompt teaches the difference.

## Actions

| Action       | What it does                                                                       |
| ------------ | ---------------------------------------------------------------------------------- |
| `navigate`   | Opens an address and returns the page.                                             |
| `act`        | Runs one or more steps in order and returns what changed.                          |
| `read`       | More of a long page, the parts that mention something, or an article's plain text. |
| `screenshot` | The visible part of the page as a picture, for what its content cannot say.        |
| `tabs`       | Lists, opens, switches and closes tabs.                                            |
| `ask_user`   | Hands the browser to the user for a sign-in, a code, a CAPTCHA, a payment, a file. |

Schemas are in [`tool.ts`](tool.ts). Every action answers with plain text.

**What the model sees.** The page's text and its controls, each with a ref such as `d3e12`. A ref belongs to one document: after the page changes, an old ref fails and the answer carries the new content. Password and card fields are listed without their values. After steps the model gets only what changed.

**Batches.** `act` takes up to 30 steps, so a form is one model call. Each step waits for its element and for the page to settle; there are no fixed delays. The batch stops early, and says how far it got, when a step fails, a page or tab opens, a dialog appears, the user takes control, or the turn is stopped. Finished steps are never repeated.

## Approval

The server decides what needs the user's approval, from the real element, its form and the page, never from the model's word alone: buying, transferring money, sending or publishing, submitting personal details, accepting terms, deleting, changing security or account settings. The model can add a `consequence` to ask for approval of a step the server would not catch; it cannot remove one.

An approval covers one action on one element of one page with the amounts and form values it was shown with. The server looks again right before acting, and asks again if anything changed. If the user answers after the turn ended, the approval works once, for ten minutes, and Atlas is told.

## Taking control

The browser belongs either to Atlas or to the user. While the user has it, every action waits, nothing on the page is read, and no picture is taken. Atlas picks up from the page as the user left it. A turn waits up to nine minutes, then ends, and Atlas continues when control comes back.

**Stop** ends what is running and refuses further actions until the user's next message.

## Configuration

| Variable                        | Required | What it is                                                                            |
| ------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `ATLAS_BROWSER_ALLOWED_HOSTS`   | no       | Private hosts the browser may open, such as `homeassistant.local:8123, 192.168.1.20`. |
| `T3CODE_SERVER_BROWSER_SANDBOX` | no       | `0` turns Chromium's sandbox off. Don't: run the setup below instead.                 |

By default the browser reaches public addresses only. A page cannot get to the local network, cloud metadata addresses or this machine, whatever its links, scripts, redirects or DNS say. A service on the Atlas machine itself needs its port in the list, and Atlas's own port and SSH stay closed even then.

**Settings → Browser → Agent browser access** turns the tool off for Atlas without closing the user's own use of the browser. No API key or subscription is involved.

## Data

Everything is in `server-browser/` in the server's state folder, readable only by the user Atlas runs as:

- `profiles/`: cookies and site storage of the `atlas-browser` profile. Separate from any personal browser and from T3 Code's preview profiles.
- `atlas-browser.json`: open tabs, and cookies that would otherwise end with the browser, so sign-ins survive a restart.
- `downloads/`: files pages download. Atlas is told their name and size; nothing opens them, and they are deleted when the server starts.

**Settings → Browser → Atlas Browser data** closes the tabs and deletes the profile and saved cookies. The browser starts on first use and closes after 30 idle minutes; its tabs come back when they are next needed.

## Setup and updates

Chromium is downloaded on first use and checked against a pinned hash. On Ubuntu 23.10 and later, its sandbox needs one setup command: see [Browser](../../docs/user/install.md#browser) in the install guide.

The version is pinned in [`PreviewBrowser.ts`](../../apps/server/src/preview/PreviewBrowser.ts). To ship a security update, change the version, sizes and hashes there as its comment says, run the check below, and deploy. The new version downloads on the next launch; the profile is kept.

## Checking it

```sh
node apps/server/scripts/atlas-browser-check.ts
```

This drives the real browser against pages served from the same machine, and prints how long a cold start, navigation, a batch, the same steps one by one, a screenshot and a takeover take. It needs no model, no key and no internet beyond the Chromium download. The server log has one `Atlas Browser` line per action with its duration and outcome, without addresses or content.

## A faster model for choosing elements

Steps find elements without a model. `ActionChooser` in [`pageActions.ts`](../../apps/server/src/atlas/browser/pageActions.ts) is the place for one: when a target matches several elements, it may pick, and whatever it picks goes through the same approval. None is installed. The ones that exist, such as TypeSafe's Jev, need a paid API key of their own, and OpenAI's computer use needs an API key too.

## Troubleshooting

- **"The browser did not start"**: run the setup command. `journalctl --user -u atlas` has the reason.
- **"is on a private network"**: add the host to `ATLAS_BROWSER_ALLOWED_HOSTS` and restart Atlas.
- **A site refuses the browser or shows a CAPTCHA**: Atlas doesn't work around it. Take control and answer it yourself, or use another site.
- **Signed out everywhere**: the data was cleared, or the site ended the session.
- **A page behaves oddly after a crash**: Atlas opens its tabs again from their addresses, so unsent form contents are lost.
