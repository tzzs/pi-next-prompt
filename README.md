# Pi Next Prompt

**English** · [简体中文](./README.zh-CN.md)

A [Pi coding agent](https://pi.dev/) extension that suggests your next message after a reply. Press **Tab** to edit the suggestion, or just start typing your own message. The current model generates the suggestion alongside its answer, so the extension makes **no extra model request**.

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

![Pi suggests a follow-up about a missing CSV row. Tab accepts it, the user adds “Use Python.” and sends it, then Esc dismisses the next suggestion.](./assets/demo.gif)

*Recorded in Pi with scripted model replies. The highlighted keys show what the user pressed.*

## Getting started

Run the install command above, then start Pi or run `/reload` in an existing session. Ask a question and leave the editor empty. If the model suggests a follow-up, it appears in gray after the turn finishes.

| Key or command | What it does |
| --- | --- |
| **Tab** | Insert the visible suggestion into your draft. You can still edit it. |
| **Esc** or typing | Dismiss the suggestion. |
| **Enter** | Send only the text in your draft. Gray text is never submitted automatically. |
| `/predict` | Check whether suggestions are enabled and see the last result. |
| `/predict test` | Show a local preview in an empty editor. No model request. |
| `/predict strong` | Add a formatting reminder to the current model's input on subsequent turns. |
| `/predict on` · `/predict off` | Return to standard mode or disable predictions. Reloading resets to standard mode. |

Tested with Pi 1.11.0 in regular and fullscreen terminal modes. Print and RPC modes are unaffected. Pi supplies the runtime dependencies. Use your existing chat model.

## Installation options

| Action | Command |
| --- | --- |
| Try once | `pi -e git:github.com/tzzs/pi-next-prompt` |
| Install for this project | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| Update | `pi update git:github.com/tzzs/pi-next-prompt` |
| Remove | `pi remove git:github.com/tzzs/pi-next-prompt` |

You can also download [pi-next-prompt.ts](./pi-next-prompt.ts) and run `pi -e ./pi-next-prompt.ts`, or place it in `~/.pi/agent/extensions/` for automatic loading. To install a local checkout, run `pi install ./pi-next-prompt` from its parent directory. Pi uses that directory in place.

When switching to the Git package, move any older single-file copy out of `~/.pi/agent/extensions/` or `.pi/extensions/` to avoid loading the extension twice. Versions 0.2.0 and later ignore the old `PI_PREDICT_MODEL` setting.

## How it works

In both modes the current model uses the conversation to predict the next message and identify its speaker. The extension asks for one JSON comment at the end of a normal answer.

```text
DictReader uses the first row as column names.
<!--pi-next:{"text":"Show me how to keep the first row.","role":"user"}-->
```

When the model identifies an assistant offer, it can supply a user request in the same comment. For example, only “Run the tests after the patch lands.” would be eligible for the editor here.

```text
<!--pi-next:{"text":"I can run the tests once the patch lands.","role":"assistant","rewrite":{"text":"Run the tests after the patch lands.","role":"user"}}-->
```

Pi Next Prompt hides the comment during streaming and removes it before saving the answer. It checks the structure, role, length, and safety of the suggestion. It never rewrites phrases locally. After the turn finishes, only a message marked `user` can appear in the empty, focused editor. A missing or malformed prediction, an unlabelled 0.3.x suggestion, or an assistant offer without a valid rewrite leaves the editor empty.

The model can still mislabel the speaker or misunderstand your intent. Review the draft before sending. There is no second model request for rewriting or verification.

**Strong mode is optional.** If the model often skips predictions, run `/predict strong` before your next question. The extension adds a formatting reminder to a copy of the latest user message in the outgoing request. Your saved message stays unchanged. This can affect the answer and prompt caching. Use `/predict on` to return to the system instruction alone.

**Cost and privacy.** The instruction, optional reminder and structured prediction use tokens in the existing request. Pi can still make requests for its own tools and retries. This extension never sends drafts to a prediction service. The model provider and other extensions that read the raw response stream can see the original output.

## Troubleshooting

- **Empty editor?** Run `/predict test`. If you see a gray preview with `[Tab]`, press Esc, ask a question and run `/predict` after the reply. If the test command is missing, update the package and run `/reload`.
- **Missing marker (`未收到预测标记`)?** Try `/predict strong`. Models can still omit the prediction. The extension never retries to get one.
- **Invalid format or missing user role?** `预测格式无效` means the structured prediction was invalid. `缺少用户口吻的建议` means the model did not supply a usable user message.
- **Filtered suggestion (`建议被过滤`)?** Placeholders, command prefixes, control characters, some common secret patterns and suggestions over 80 characters are rejected. An existing draft, an open completion menu, a narrow terminal or an interrupted reply can also prevent display.
- **Seeing a marker in the answer?** Models can deviate from the expected format. For exact JSON, code, or verbatim output, use `/predict off` before sending your request.
- **Using another custom editor?** Pi Next Prompt skips setup if another extension already owns the editor. An editor loaded later may replace it. Older Pi versions may lack the required hooks.

## Development

With Node.js 24, run the following from the repository root.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

On Unix with Python 3 and `pexpect`, run `npm run test:terminal` to test both terminal modes against a local mock provider. The test checks request counts, streaming, keyboard controls, and saved messages without a live API key.

[Pi extension API](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [Changelog](./CHANGELOG.md) · [MIT License](./LICENSE)
