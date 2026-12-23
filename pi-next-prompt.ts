import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, renderFakeCursor, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const MARKER = "<!--pi-next:";
const HEADER = /<!--[ \t]*pi-next[ \t]*[:：]/i;
const INSTRUCTION = `Write the full assistant answer in normal Markdown first. Only after the answer, predict the user's next message to the assistant. Append a single JSON comment: ${MARKER}{"text":"...","role":"user"}-->
Infer the next goal from the conversation. Draft a new follow-up in the user's language and style (max 80 characters). Do not repeat the question or answer. After writing the text, check who is speaking and who would do the work. For an assistant offer use role "assistant" and add "rewrite":{"text":"...","role":"user"} in the same object, turning the offer into a user request with all conditions intact. Omit the comment for tool calls, strict output, uncertainty, decisions, consent, secrets or commands.`;

function reminder(prompt: string) {
  return /\p{Script=Han}/u.test(prompt)
    ? `\n\n[Pi 输入框] 按以下格式输出两部分。先正常回答，再预测我作为用户读完后会发给助手的新请求或追问。不要重复原问题。最后一行用 JSON 标明发言人。\n你的完整回答\n${MARKER}{"text":"我的追问","role":"user"}-->`
    : `\n\n[Pi input hint] Write two parts in this format:\nYour full answer in Markdown\n${MARKER}{"text":"my follow-up question","role":"user"}-->\nReplace "my follow-up question" with my likely next message. Only inside the comment write as the user addressing the assistant.`;
}

const SENSITIVE = /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}|\bBearer\s+\S+|(?:api[_-]?key|password|access[_-]?token|密钥|密码)["']?\s*[:=：]\s*\S/i;

function candidate(raw: string): string {
  const text = raw.trim().replace(/^(?:"(.*)"|“(.*)”)$/u, "$1$2").trim();
  if (!text || /^(?:TEXT|\.\.\.|…|my follow-up question|我的追问)$/i.test(text) ||
      [...text].length > 80 || SENSITIVE.test(text)) return "";
  // Model output is untrusted, including terminal escapes and bidi overrides.
  if (/[\p{Cc}\p{Zl}\p{Zp}\u200b\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text)) return "";
  if (/^(?:SKIP\b|NONE\b|[!/@`]|(?:user|assistant|agent|用户|助手|建议)\s*[:：])/i.test(text)) return "";
  return text;
}

// The model determines the speaker in context. Never use an unlabelled string
// or promote an assistant draft to a user message when a rewrite is missing.
function readPrediction(raw: string) {
  const invalid = { text: "", status: "上轮预测格式无效" };
  const unconfirmed = { text: "", status: "上轮缺少用户口吻的建议" };
  const filtered = { text: "", status: "上轮建议被过滤" };
  let draft: unknown;
  try {
    draft = JSON.parse(raw);
  } catch {
    return invalid;
  }
  if (!isDraft(draft)) return invalid;
  const rewritten = draft.role === "assistant";
  const selected = rewritten ? draft.rewrite : draft;
  if (!isDraft(selected) || selected.role !== "user" || "rewrite" in selected) return unconfirmed;
  const text = candidate(selected.text);
  if (!text || SENSITIVE.test(draft.text)) return filtered;
  if (rewritten && text === candidate(draft.text)) return unconfirmed;
  return { text, status: rewritten ? "上轮模型已改写为用户口吻" : "上轮已生成建议" };
}

function isDraft(value: unknown): value is { text: string; role: string; rewrite?: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "text" in value && typeof value.text === "string" && !!value.text.trim()
    && "role" in value && typeof value.role === "string";
}

// Ignore code examples. Some providers put the comment first, attach it to
// punctuation, or pretty-print JSON across multiple lines.
function splitMarker(text: string, streaming: boolean) {
  if (!text.includes("<")) return;
  const end = text.trimEnd();
  let start = end.lastIndexOf("<!--");
  const match = start < 0 ? null : HEADER.exec(end.slice(start));
  if (!match) {
    if (!streaming) return;
    // Hide possible prefixes even when the stream splits the opening delimiter.
    start = end.lastIndexOf("<");
    if (!MARKER.startsWith(end.slice(start).replace(/[ \t]/g, "").toLowerCase())) return;
  }
  const token = end.slice(start);

  const lineStart = end.lastIndexOf("\n", start) + 1;
  const prefix = end.slice(lineStart, start);
  const standalone = /^ {0,3}$/.test(prefix);
  if (!standalone && !/[。！？.!?][ \t]*$/.test(prefix)) return;
  const close = token.indexOf("-->");
  const raw = match && close >= 0 ? token.slice(match[0].length, close) : undefined;
  if (close >= 0 && close + 3 !== token.length) {
    if (lineStart !== 0 || !standalone) return;
    const rest = text.slice(start + close + 3);
    if (!/^[ \t]*\r?\n/.test(rest)) return;
    return { body: rest.replace(/^[ \t]*\r?\n/, ""), raw };
  }
  const from = standalone ? lineStart : lineStart + prefix.trimEnd().length;
  const body = text.slice(0, from).replace(/\r?\n$/, "");
  if (body.includes("```") || body.includes("~~~")) {
    let fence = "";
    for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
      if (!fence) fence = match[1];
      else if (match[1].startsWith(fence) && !match[2].trim()) fence = "";
    }
    if (fence) return;
  }
  return { body, raw };
}

function splitFooter(text: string, streaming: boolean) {
  const footer = splitMarker(text, streaming);
  if (!footer) return;
  // A repeated footer is ambiguous. Strip all copies without choosing one.
  let extra;
  while ((extra = splitMarker(footer.body, streaming))) {
    footer.body = extra.body;
    footer.raw = "";
  }
  return footer;
}

class NextPromptEditor extends CustomEditor {
  private ghost = "";
  private displayed = false;
  dim = (s: string) => s;

  available() {
    return this.focused && !this.getText() && !this.isShowingAutocomplete();
  }

  cancel() {
    this.displayed = false;
    if (this.ghost) {
      this.ghost = "";
      this.tui.requestRender();
    }
  }

  show(text: string) {
    this.ghost = text;
    this.tui.requestRender();
  }

  override setText(text: string) {
    this.cancel();
    super.setText(text);
  }

  override insertTextAtCursor(text: string) {
    this.cancel();
    super.insertTextAtCursor(text);
  }

  override handleInput(data: string) {
    const shown = this.displayed && this.available() ? this.ghost : "";
    this.cancel();
    if (shown && matchesKey(data, "tab")) {
      super.insertTextAtCursor(shown);
      return;
    }
    if (shown && matchesKey(data, "escape")) return;
    super.handleInput(data);
  }

  override render(width: number) {
    const lines = super.render(width);
    this.displayed = false;
    if (!this.ghost || !this.available()) return lines;

    // Keep Pi's real cursor and IME marker. Only change the rendered blank cells.
    const cursor = CURSOR_MARKER + renderFakeCursor(" ");
    const row = lines.findIndex(line => line.includes(cursor));
    if (row < 0) return lines;
    const start = lines[row].slice(0, lines[row].indexOf(cursor) + cursor.length);
    const indent = visibleWidth(start);
    const room = width - indent - this.getPaddingX();
    if (room < 12) return lines;
    const preview = wrapTextWithAnsi(this.ghost + "  [Tab]", room);
    if (preview.length > 3 || preview.some(line => visibleWidth(line) > room)) return lines;
    lines.splice(row, 1, ...preview.map((line, i) =>
      (i ? " ".repeat(indent) : start) + this.dim(line) + " ".repeat(width - indent - visibleWidth(line))
    ));
    this.displayed = true;
    return lines;
  }
}

export default function nextPrompt(pi: ExtensionAPI) {
  let editor: NextPromptEditor | undefined;
  let enabled = true;
  let strong = false;
  let status = "等待下一轮回复";
  let active = false;
  let pending = "";

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    if (ctx.ui.getEditorComponent()) {
      ctx.ui.notify("检测到其他自定义编辑器，已跳过下一句预测。", "warning");
      return;
    }
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      editor = new NextPromptEditor(tui, theme, keys, { embedWorkingStatus: true });
      editor.dim = text => ctx.ui.theme.fg("dim", text);
      return editor;
    });
  });

  function clear() {
    pending = "";
    editor?.cancel();
  }
  pi.on("agent_start", clear);
  pi.on("model_select", clear);
  pi.on("session_tree", clear);
  pi.on("session_shutdown", () => {
    clear();
    active = false;
    editor = undefined;
  });

  pi.registerCommand("predict", {
    description: "下一句预测  /predict [test|strong|on|off]",
    handler: async (args, ctx) => {
      const mode = args.trim();
      if (!editor) return ctx.ui.notify("预测需要 Pi 终端的默认编辑器。", "warning");
      if (mode === "test") {
        if (!enabled) return ctx.ui.notify("请先用 /predict on 开启预测。", "warning");
        if (active || !ctx.isIdle() || ctx.hasPendingMessages() || !editor.available()) {
          return ctx.ui.notify("请等回复结束，清空输入框后重试。", "warning");
        }
        editor.show("本地预览，按 Tab 填入，按 Esc 取消。");
        return;
      }
      if (mode) {
        if (!["on", "strong", "off"].includes(mode)) {
          return ctx.ui.notify("用法  /predict [test|strong|on|off]", "warning");
        }
        enabled = mode !== "off";
        strong = mode === "strong";
        clear();
        status = "等待下一轮回复";
      }
      const label = strong ? "增强模式" : "随回复生成";
      ctx.ui.notify(enabled ? `下一句预测已开启 · ${label} · ${status}` : "本次会话已关闭下一句预测。", "info");
    },
  });

  // Keep the instruction stable across turns so the provider can reuse its prompt cache.
  pi.on("before_agent_start", event => {
    clear();
    // Leave requests about the marker itself alone, including requests to print it verbatim.
    active = enabled && !!editor && event.messageType === "user" &&
      !SENSITIVE.test(event.prompt) && !HEADER.test(event.prompt);
    if (!active) {
      status = "上轮输入跳过预测";
      return;
    }
    status = "等待模型回复";

    const options = event.systemPromptOptions;
    if (options.forceSystemPrompt !== undefined) {
      return { systemPrompt: event.systemPrompt + "\n\n" + INSTRUCTION };
    }
    options.sections.pi_next_prompt = INSTRUCTION;
  });

  // Opt-in only. Add the hint to a copy for this request, never to the saved user message.
  pi.on("context", ({ messages }) => {
    if (!active || !enabled || !strong) return;
    const last = messages.at(-1);
    if (last?.role !== "user") return;
    const content = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
    const prompt = content.map(b => b.type === "text" ? b.text : "").join("\n");
    if (!prompt.trim() || SENSITIVE.test(prompt) || HEADER.test(prompt)) return;
    const hint = { type: "text" as const, text: reminder(prompt) };
    return { messages: [...messages.slice(0, -1), { ...last, content: [...content, hint] }] };
  });

  pi.registerMarkdownTransformer((text, { isStreaming }) => {
    if (!active || !isStreaming) return text;
    return splitFooter(text, true)?.body ?? text;
  }, { messageTypes: ["assistant"] });

  // Pi applies this replacement before displaying and persisting the completed message.
  pi.on("message_end", ({ message }, ctx) => {
    if (!active) return;
    if (message.role === "user" || message.role === "toolResult") pending = "";
    if (message.role !== "assistant") return;
    pending = "";
    const complete = message.stopReason === "stop" && !message.content.some(b => b.type === "toolCall");
    status = complete ? "上轮没有正文" : "上轮回复未正常结束";
    const blocks = message.content;
    const index = blocks.findLastIndex(b => b.type === "text" && b.text.trim().length > 0);
    const block = blocks[index];
    if (block?.type !== "text") return;
    const footer = splitFooter(block.text, false);
    if (!footer) {
      if (complete) status = strong ? "未收到预测标记" : "未收到预测标记，可试 /predict strong";
      return;
    }

    const content = blocks.slice();
    let body = footer.body;
    const hasBody = !!body.trim() || blocks.some((b, i) => i !== index && b.type === "text" && b.text.trim());
    if (complete && !hasBody) {
      // Recover plain answers accidentally enclosed in the old marker, never JSON drafts.
      const raw = footer.raw?.trim();
      if (raw && !raw.startsWith("{") && !raw.startsWith("[")) {
        status = "模型只返回了预测标记，内容已保留为正文";
        body = raw;
      } else {
        status = "模型只返回了预测标记，缺少正文";
        ctx.ui.notify("模型只返回了预测标记。可用 /predict off 关闭预测后重试。", "warning");
      }
    } else if (enabled && complete && hasBody) {
      if (footer.raw === undefined) status = "上轮预测标记不完整";
      else {
        const result = readPrediction(footer.raw);
        const repeatsAnswer = blocks.some((b, i) =>
          b.type === "text" && (i === index ? body : b.text).trim() === result.text);
        if (result.text && repeatsAnswer) status = "上轮建议重复了回复正文";
        else {
          pending = result.text;
          status = result.status;
        }
      }
    }
    if (body) content[index] = { ...block, text: body };
    else content.splice(index, 1);
    return { message: { ...message, content } };
  });

  // A turn may include tools, continuations and retries. Only offer the last successful result.
  pi.on("agent_settled", (event, ctx) => {
    const text = pending;
    pending = "";
    active = false;
    if (!enabled || !editor) return;
    if (event.aborted) {
      status = "上轮已中止";
      return;
    }
    if (!text) return;
    if (!ctx.isIdle() || ctx.hasPendingMessages()) status = "会话繁忙或有排队消息";
    else if (!editor.available()) status = "输入框已占用或未聚焦";
    else editor.show(text);
  });
}
