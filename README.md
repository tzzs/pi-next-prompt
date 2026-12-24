# Pi Next Prompt · Suggestions and session recaps

**English** · [简体中文](./README.zh-CN.md)

Pi Next Prompt suggests your next message in the [Pi coding agent](https://pi.dev/) terminal. After Pi finishes a reply, a suggestion can appear in gray in the empty editor. Press **Tab** or **→** to accept it, edit the draft, then press **Enter** to send. Press **Esc** or start typing to dismiss it. Returning after a break? Run **`/recap`** to see the goal, current progress and next step.

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

**Smart mode is on by default.** It can make **one additional, potentially billable model request** per completed turn. Run `/recap instant` to get a recap and a suggestion from that same request. Use `/predict inline` for suggestions in the existing request or `/predict off` to disable them.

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

Run `/predict` to check the active settings, paused features and total extension requests by type. It also shows the latest request's model, context source and reported cache reads and writes. `/predict test` checks the editor locally.

### Use a separate model

`/predict model` shows the current prediction target. Type `/predict model ` followed by a provider and model ID from Pi. For instance, if Pi has a provider named `local` with a model named `small`, use `/predict model local/small`. Use `/predict model current` to follow the chat model again. This setting applies to Smart predictions and instant recaps. Selecting a model on another provider sends that provider the recent text described below. An unavailable selection skips the request without falling back to another model.

### Save or reset preferences

Changes apply to the current session by default. Run `/predict save` to save the prediction mode, prediction model, Smart cache permission and recap mode **across projects**. Pi stores these four settings in `pi-next-prompt.json` in its user directory (normally `~/.pi/agent/`). Review the model and cache permissions before saving them globally.

At startup, environment variables override saved values, which override built-in defaults. `/predict reset` removes saved preferences and reapplies the environment and built-in defaults. The timeout is set only through the environment.

| Variable | Default | Accepted values |
| --- | --- | --- |
| `PI_NEXT_PROMPT_MODE` | `smart` | `smart`, `inline`, `strong`, `off` |
| `PI_NEXT_PROMPT_MODEL` | `current` | `current` or `provider/model-id`, including IDs with slashes |
| `PI_NEXT_PROMPT_CACHE` | `0` | `1` allows Smart to reuse the main request prefix |
| `PI_NEXT_PROMPT_RECAP` | `0` | `0` for manual only, `away` (or `1`) for away recaps, `instant` for recaps with Smart predictions |
| `PI_NEXT_PROMPT_TIMEOUT_MS` | `15000` | 1000–120000 milliseconds per prediction or recap, including the initial prediction delay |

For example, `PI_NEXT_PROMPT_MODE=inline pi` starts Pi without additional prediction requests. The legacy `PI_PREDICT_MODEL` variable remains ignored.

## Session recaps

| Command | Behavior |
| --- | --- |
| `/recap` | Show the recap for the current point in the conversation. Ask the chat model only if none is available. |
| `/recap refresh` | Ask the chat model for a new recap even if one is available. |
| `/recap instant` | Generate a recap alongside each eligible Smart prediction. |
| `/recap away` or `/recap on` | Switch to away recaps starting with your next turn. |
| `/recap off` | Disable automatic recaps. Manual recaps remain available. This is the default. |
| `/recap status` | Check the setting, last status and reported cache reads when available. |

**Instant recaps** start with the first eligible reply. Smart asks for a recap and a suggestion in the same background request as soon as the reply finishes. It checks each result separately, so a recap can appear even when there's no safe suggestion. This mode schedules no further request when you switch away. Switching to inline, strong or off pauses instant recaps until you return to Smart.

**Away recaps** require three usable exchanges on the current branch, at least three minutes since the last completed turn, an unfocused terminal, an empty editor, an idle session and enough time to reuse the cached request. At most one away recap runs per turn. Returning to the terminal cancels an unfinished away request. Manual and away recaps work even with `/predict off`. Generating a new one can incur an extra model request.

Recaps appear above the editor in up to 400 characters. **Tab** or **→** accepts only the suggestion. Typing hides the recap. Run `/recap` to show it again without a model request. If a recap request is already in flight, typing `/recap` waits for that result. The extension keeps the filtered text in memory for the current session and branch position, outside session history. Starting a turn, changing settings, switching models or branches, or compacting the session clears it.

## Reuse the main prompt cache

Run `/predict cache on` to try prefix reuse for Smart predictions and instant recaps with `/predict model current`. Check the setting with `/predict cache` or use `/predict cache off` to restore short requests. Separately, `/recap away` allows prefix reuse for away and manual recaps. Both permissions default to off. Enabling either takes effect at the start of the next turn. Disabling one revokes it immediately.

- Reuse currently requires Pi's `anthropic-messages` API, a message cache breakpoint and reported cache reads or writes. The session, branch, model, provider and endpoint must still match. The extension skips reuse for detected secret patterns, server-side tools or fixed thinking budgets.
- The local reuse window starts when Pi Next Prompt captures the request prefix and lasts for 90% of its expected cache lifetime. The extension estimates a fresh window from dispatch only if a successful request uses that same prefix and model and reports at least as many cached input tokens as the original request read and wrote combined. A long reply can leave too little time for an away recap.
- **Enabling reuse temporarily holds the main request prefix in memory and can resend it to the same model.** It can contain system instructions, tool definitions, prior tool results, thinking blocks and images. The extension keeps Pi's original cache breakpoint and appends the latest answer text and a temporary instruction. It never executes returned tool calls. Leave both switches off for sensitive work.
- Background requests do not rerun other extensions' `before_provider_request` hooks. A filter that loads after Pi Next Prompt can redact the main request too late to change the captured prefix. If you rely on outbound redaction, leave sharing off and avoid sending sensitive text through Smart or manual recaps.
- Without an eligible prefix, Smart predictions, instant recaps and manual recaps use visible text from up to four recent exchanges. An explicitly selected prediction model always uses this short request. Away recaps skip the turn. A failed request never triggers a second attempt with a shorter transcript.
- A hit can refresh the matched prefix's lifetime. The provider determines actual hits and cost. Reading a long cached prefix can cost more than sending a short excerpt, and a miss can incur full input charges. The extension leaves [Pi's cache warming](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/settings.md#model-and-thinking) unchanged and never runs a periodic keep-alive loop.

## What gets sent

**Smart mode** leaves your main system prompt, user message, streamed answer and saved reply unchanged. After a successful turn it waits 180 ms and checks the editor and session again. It then asks Pi's model registry for one short completion. In that single request the model classifies the reply and predicts a specific follow-up in your language and style. A reply marked as a decision or a closed exchange never supplies a draft. For a routine offer, the model is asked to write a user request preserving timing and conditions.

- The default short request contains a prediction instruction and text from up to four completed exchanges on the current branch, capped at 600 characters per user message and 1,200 per answer. Longer messages use the beginning and end. System prompts, hidden reasoning, tool calls, tool results, image blocks and unsent drafts are excluded. Text pasted into a message or quoted in the final reply can still be included.
- Common secret patterns cause an exchange and older history to be skipped. This check cannot identify every secret. Disable predictions for sensitive conversations.
- Typing, pasting, changing models or starting another turn cancels pending work. Late results are discarded. A provider may still charge for work already started. Smart requests up to 192 output tokens, or 512 for the combined prediction and instant recap, with zero retries. Provider support varies.
- Each speaker's text is quoted separately. The model sees examples in Chinese or English and is asked to use your language. If it labels a draft as routine work, the extension also checks for common English and Chinese terms for pushes, releases and deployments. This extra check can miss other wording or suppress an innocent request.
- Short predictions use a separate cache identifier and a stable prompt prefix to allow reuse between predictions where the provider supports it. Unaccepted suggestions never enter Pi's session history.

**Inline and strong modes** add an instruction to the chat request. The model can append a comment such as `<!--pi-next:{"text":"Show me how to keep the first row.","role":"user"}-->`. The extension hides recognized comments during streaming and removes them before Pi saves the answer. An assistant offer needs a model-supplied user rewrite in the same comment. The extra text uses tokens, and formatting instructions can affect answers or caching. For strict output, use smart mode or turn prediction off.

The model chooses the wording. The extension checks the response format and filters commands, control characters, placeholders and overly long drafts. It has no phrase table for rewriting assistant speech. **Review suggestions before sending.** A model may still misclassify a decision, miss a condition or choose the wrong speaker.

## Install and update

| Action | Command |
| --- | --- |
| Try once | `pi -e git:github.com/tzzs/pi-next-prompt` |
| Install for this project | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| Update a Git install | `pi update git:github.com/tzzs/pi-next-prompt` |
| Pin version 0.8.0 | `pi install git:github.com/tzzs/pi-next-prompt@v0.8.0` |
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

On Unix with Python 3 and `pexpect`, run `npm run test:terminal`. This drives real Pi terminals in both layouts against a local mock provider and checks cache breakpoints, request counts, cancellation, keyboard controls and saved messages. No live API key is needed. Run `TEST_AUTO_RECAP=1 npm run test:terminal` for the away recap check, which waits three minutes in each terminal mode.

[Issues](https://github.com/tzzs/pi-next-prompt/issues) · [Issue labels](https://github.com/tzzs/pi-next-prompt/labels) · [Pi extension API](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [Changelog](./CHANGELOG.md) · [MIT License](./LICENSE)

Related GitHub topics · [pi-coding-agent](https://github.com/topics/pi-coding-agent) · [pi-extension](https://github.com/topics/pi-extension) · [prompt-suggestions](https://github.com/topics/prompt-suggestions) · [ghost-text](https://github.com/topics/ghost-text)
