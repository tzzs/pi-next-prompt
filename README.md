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
| `/predict off` · `/predict on` | Disable or enable suggestions for this session. Reloading the extension turns them back on. |

Tested with Pi 1.11.0 in regular and fullscreen terminal modes. Print and RPC modes are unaffected. Pi supplies the runtime dependencies. Use your existing chat model.

## Installation options

| Action | Command |
| --- | --- |
| Try once | `pi -e git:github.com/tzzs/pi-next-prompt` |
| Install for this project | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| Update | `pi update git:github.com/tzzs/pi-next-prompt` |
| Remove | `pi remove git:github.com/tzzs/pi-next-prompt` |

You can also download [pi-next-prompt.ts](./pi-next-prompt.ts) and run `pi -e ./pi-next-prompt.ts`, or place it in `~/.pi/agent/extensions/` for automatic loading. To install a local checkout, run `pi install ./pi-next-prompt` from its parent directory. Pi uses that directory in place.

When switching to the Git package, move any older single-file copy out of `~/.pi/agent/extensions/` or `.pi/extensions/` to avoid loading the extension twice. Version 0.2.0 ignores the old `PI_PREDICT_MODEL` setting.

## How it works

The extension adds a short instruction to the system prompt. When a follow-up seems likely, the model can append one line to its answer.

```text
DictReader uses the first row as column names.
<!--pi-next:Show me how to keep it.-->
```

Pi Next Prompt hides the marker during streaming and removes a recognized final line before Pi saves the assistant message. Once tools, retries, and queued messages have finished, the extension displays the suggestion in the empty, focused editor. If the model omits it, the editor stays empty.

**Cost and privacy.** The instruction and optional suggestion use tokens in the existing request. Pi can still make requests for its own tools and retries. This extension never sends drafts to a prediction service. The model provider and other extensions that read the raw response stream can see the original output. Review suggestions before sending them.

## Troubleshooting

- **No suggestion?** Run `/predict`. Suggestions are optional. An existing draft, an open completion menu, a narrow terminal, or an interrupted reply can prevent display. The extension also filters long suggestions, command prefixes, control characters, and some common secret patterns.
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
