# Pi Next Prompt

**English** · [简体中文](./README.zh-CN.md)

Pi Next Prompt suggests your next message in the [Pi coding agent](https://pi.dev/) terminal. After Pi finishes a reply, a suggestion can appear in gray in the empty editor. Press **Tab** or **→** to accept it, edit the draft, then press **Enter** to send. Press **Esc** or start typing to dismiss it.

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

**Smart mode is on by default.** It can make **one additional, potentially billable model request** per completed turn. Use `/predict inline` for suggestions in the existing request or `/predict off` to disable them.

![Right Arrow accepts the suggestion to ask how to keep the first CSV row. The user adds “Use Python.” and presses Enter to send. Esc dismisses the next suggestion.](./assets/demo.gif)

*Recorded in the Pi terminal with scripted replies. Watch the gray suggestion become an editable draft when the Right Arrow key lights up.*

## Try it

1. Start Pi or run `/reload` after installing or updating.
2. Run `/predict test` to see a local preview without calling a model. Try **Tab** or **→** and edit the result.
3. Ask a question and leave the editor empty. A suggestion can appear once the reply, tool calls and retries have finished. The text stays outside the draft until you accept it. **Enter alone never sends gray text.**

Tested on Pi 1.11.0 in regular and fullscreen terminals. Pi supplies the runtime dependencies. The extension leaves print and RPC modes alone.

## Choose a mode

| Command | Behavior | Extra prediction requests |
| --- | --- | --- |
| `/predict smart` or `/predict on` | Predict in the background using the current chat model or your chosen model. | Up to one per eligible turn |
| `/predict inline` | Ask the chat model to include a hidden suggestion with its answer. | None |
| `/predict strong` | Use inline mode with an additional formatting reminder on a copy of the outgoing user message. | None |
| `/predict off` | Cancel any pending prediction and disable suggestions. | None |

Run `/predict` for the mode and last result. In smart mode it also shows the model, prediction attempts since loading, and the last token and cache-read counts when available. `/predict test` checks the editor locally. Commands apply until a reload or restart.

### Use a separate model

`/predict model` shows the current prediction target. Type `/predict model ` followed by a provider and model ID from Pi. For instance, if Pi has a provider named `local` with a model named `small`, use `/predict model local/small`. Use `/predict model current` to follow the chat model again. This setting affects only smart predictions. Selecting a model on another provider sends that provider the recent text described below. An unavailable selection skips prediction without falling back to another model.

To change startup defaults, set environment variables before launching Pi.

| Variable | Default | Accepted values |
| --- | --- | --- |
| `PI_NEXT_PROMPT_MODE` | `smart` | `smart`, `inline`, `strong`, `off` |
| `PI_NEXT_PROMPT_MODEL` | `current` | `current` or `provider/model-id`, including IDs with slashes |
| `PI_NEXT_PROMPT_TIMEOUT_MS` | `15000` | 1000–120000 milliseconds, including the initial delay |

For example, `PI_NEXT_PROMPT_MODE=inline pi` starts Pi without additional prediction requests. The legacy `PI_PREDICT_MODEL` variable remains ignored.

## What gets sent

**Smart mode** leaves your main system prompt, user message, streamed answer and saved reply unchanged. After a successful turn it waits 180 ms and checks the editor and session again. It then asks Pi's model registry for one short completion with no tools. In that single request the model classifies the reply and predicts a specific follow-up in your language and style. A reply marked as a decision or a closed exchange never supplies a draft. For a routine offer, the model is asked to write a user request preserving timing and conditions.

- The request contains a prediction instruction and text from up to four completed exchanges on the current branch, capped at 600 characters per user message and 1,200 per answer. Longer messages use the beginning and end. System prompts, hidden reasoning, tool calls, tool results, image blocks and unsent drafts are excluded. Text pasted into a message or quoted in the final reply can still be included.
- Common secret patterns cause an exchange and older history to be skipped. This check cannot identify every secret. Disable predictions for sensitive conversations.
- Typing, pasting, changing models or starting another turn cancels pending work. Late results are discarded. A provider may still charge for work already started. The extension asks for up to 192 output tokens and zero retries. Provider support varies.
- Each speaker's text is quoted separately. The model sees examples in Chinese or English and is asked to use your language. If it labels a draft as routine work, the extension also checks for common English and Chinese terms for pushes, releases and deployments. This extra check can miss other wording or suppress an innocent request.
- A separate cache identifier and a stable prompt prefix allow reuse between predictions where the provider supports it. Cache hits and reuse of the main chat's context are not guaranteed. Unaccepted suggestions never enter Pi's session history.

**Inline and strong modes** add an instruction to the chat request. The model can append a comment such as `<!--pi-next:{"text":"Show me how to keep the first row.","role":"user"}-->`. The extension hides recognized comments during streaming and removes them before Pi saves the answer. An assistant offer needs a model-supplied user rewrite in the same comment. The extra text uses tokens, and formatting instructions can affect answers or caching. For strict output, use smart mode or turn prediction off.

The model chooses the wording. The extension checks the response format and filters commands, control characters, placeholders and overly long drafts. It has no phrase table for rewriting assistant speech. **Review suggestions before sending.** A model may still misclassify a decision, miss a condition or choose the wrong speaker.

## Install and update

| Action | Command |
| --- | --- |
| Try once | `pi -e git:github.com/tzzs/pi-next-prompt` |
| Install for this project | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| Update a Git install | `pi update git:github.com/tzzs/pi-next-prompt` |
| Pin version 0.5.1 | `pi install git:github.com/tzzs/pi-next-prompt@v0.5.1` |
| Remove | `pi remove git:github.com/tzzs/pi-next-prompt` |

For a single-file installation, download [pi-next-prompt.ts](./pi-next-prompt.ts) and run `pi -e ./pi-next-prompt.ts`, or put it in `~/.pi/agent/extensions/`. To load a local checkout, run `pi install ./pi-next-prompt` from its parent directory. Move any old standalone copy out of the user or project extensions directory when switching to a Git install.

## Troubleshooting

- **No gray text** — Try `/predict test`. If it shows `[Tab/→]`, dismiss it and ask a normal question. Wait for prediction to finish before typing `/predict`, since typing cancels the request. An existing draft, open completion menu, queued message, interrupted answer or preview exceeding three lines also suppresses suggestions.
- **No usable result** — The model can abstain (`没有合适的建议`) or return invalid (`预测格式无效`) or filtered (`建议被过滤`) text. A slow model may time out (`后台预测超时`). Check `/predict model`, try a faster configured model or increase the timeout.
- **Missing inline marker** — If `/predict` reports `未收到预测标记`, try `/predict strong` or switch to smart mode. A model can omit the marker or format it incorrectly.
- **No preview** — Make sure the extension loaded once and Pi's default editor is available. Another custom editor can take precedence. Older Pi versions may lack required hooks.

## Development

With Node.js 24, run the following in the repository root.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

On Unix with Python 3 and `pexpect`, run `npm run test:terminal`. This drives real Pi terminals in both layouts against a local mock provider and checks requests, cancellation, keyboard controls and saved messages. No live API key is needed.

[Issues](https://github.com/tzzs/pi-next-prompt/issues) · [Issue labels](https://github.com/tzzs/pi-next-prompt/labels) · [Pi extension API](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [Changelog](./CHANGELOG.md) · [MIT License](./LICENSE)

Related GitHub topics · [pi-coding-agent](https://github.com/topics/pi-coding-agent) · [pi-extension](https://github.com/topics/pi-extension) · [prompt-suggestions](https://github.com/topics/prompt-suggestions) · [ghost-text](https://github.com/topics/ghost-text)
