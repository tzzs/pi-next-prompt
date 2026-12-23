import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, renderFakeCursor, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const MARKER = "<!--pi-next:";
const HEADER = /<!--[ \t]*pi-next[ \t]*[:：]/i;
const INSTRUCTION = `Answer normally. After each conversational answer append one final line in the format ${MARKER}...--> with the exact request or question the USER would type next to the assistant. Write this line in the user's voice and language, at most 80 characters. No assistant offers, role labels, secrets, decisions, consent or commands. Omit for tool calls and strict-format requests.`;

function reminder(prompt: string) {
  return /\p{Script=Han}/u.test(prompt)
    ? `\n\n[Pi 输入框] 回答后，请预测我会发给你的下一句话，放在最后一行。该行用用户口吻向助手提问或提出请求。严格遵守以下格式：\n你的回答\n${MARKER}我的追问-->`
    : `\n\n[Pi input hint] Write two parts in this format:\nYour normal answer\n${MARKER}my follow-up question-->\nReplace "my follow-up question" with a request or question I could send you next. Only inside the comment, write as the user addressing the assistant.`;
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

// Only rewrite a recognizable offer. Never infer a choice or turn a status
// report into a request. Validate both the extracted action and the final draft.
function userVoice(text: string): string {
  // A user may be asking whether they can send the assistant a file.
  if (/^我(?:可以|能)给[你您].*吗[？?]?$/.test(text)) return text;
  const zh = text.match(/^[你您]?(?:是否)?(?:要不要|要不|需不需要|需要|希望|想让|要)我(?!们|提供|上传|贴出)/)
    ?? text.match(/^如果[你您](?:愿意|需要|想)[，, ]*我(?:可以|能|来|会|将)/)
    ?? text.match(/^我(?:可以|能|来|会|将)(?=(?:继续|再|先|直接|顺便)?(?:帮助?|为|替|给)[你您])/);
  if (zh) {
    const action = text.slice(zh[0].length).trim()
      .replace(/[？?。！!]+$/, "")
      .replace(/(?:吗|呢|(?<!什|怎)么)$/, "")
      .replace(/^来/, "")
      .replace(/^(继续|再|先|直接|顺便)?(?:帮助?|为|替|给)[你您]/, "$1")
      .trim();
    if (!candidate(action) || /还是|或者|[？?]|^(?:怎么|如何|做什么)/.test(action)) return "";
    const task = action.replace(/[你您]的/g, "我的").replace(/给[你您](?=看|$)/, "给我");
    const prefix = task === "继续" || task.includes("我") ? "请" : "帮我";
    return candidate(prefix + task + "。");
  }

  const en = text.match(/^(?:(?:would you like|do you (?:want|need)) me to|shall I|let me(?! know))\b/i)
    ?? text.match(/^if you(?:['’]d like| want),? I (?:can|could)\b/i)
    ?? text.match(/^(?:I (?:can|could)|can I)(?= (?:help you\b|.* for you\b))/i);
  if (en) {
    const action = text.slice(en[0].length).trim()
      .replace(/[.!?]+$/, "")
      .replace(/ for you$/i, "")
      .trim();
    if (!candidate(action) || /\bor\b|\?|^help you$/i.test(action)) return "";
    const task = action.replace(/\byour(?= )/gi, "my")
      .replace(/\b(help|show|tell|send|give|walk|to|for) you\b/gi, "$1 me");
    return candidate("Please " + task + ".");
  }

  if (/^(?:用户(?:可能|接下来|想要)|the user (?:might|may|wants)\b|how can I help you\b)/i.test(text)) return "";
  return text;
}

// Some models put the comment right after the final punctuation, or on the
// first line. Preserve ordinary inline comments, indented code and fenced examples.
function splitFooter(text: string, streaming: boolean) {
  if (!text.includes("<")) return;
  const first = text.match(/^ {0,3}<!--[ \t]*pi-next[ \t]*[:：]([^\r\n]*?)-->[ \t]*\r?\n(?=\s*\S)/i);
  if (first) return { body: text.slice(first[0].length), raw: first[1] };

  const end = text.trimEnd();
  const lineStart = end.lastIndexOf("\n") + 1;
  const line = end.slice(lineStart);
  const match = HEADER.exec(line);
  const pos = match?.index ?? line.lastIndexOf("<");
  if (pos < 0) return;
  const token = line.slice(pos);
  // Hide possible prefixes only while the opening delimiter is still streaming.
  if (!match && !(streaming && MARKER.startsWith(token.replace(/[ \t]/g, "").toLowerCase()))) return;
  const prefix = line.slice(0, pos);
  const standalone = /^ {0,3}$/.test(prefix);
  if (!standalone && !/[。！？.!?][ \t]*$/.test(prefix)) return;
  const start = standalone ? lineStart : lineStart + prefix.trimEnd().length;
  const body = text.slice(0, start).replace(/\r?\n$/, "");
  if (body.includes("```") || body.includes("~~~")) {
    let fence = "";
    for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
      if (!fence) fence = match[1];
      else if (match[1].startsWith(fence) && !match[2].trim()) fence = "";
    }
    if (fence) return;
  }
  const close = token.indexOf("-->");
  if (close >= 0 && close + 3 !== token.length) return;
  return { body, raw: match && close >= 0 ? token.slice(match[0].length, close) : undefined };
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
  pi.on("message_end", ({ message }) => {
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
    if (complete && !hasBody && footer.raw?.trim()) {
      // Some models wrap the entire answer. Never discard it or offer it as user input.
      status = "模型只返回了预测标记，内容已保留为正文";
      body = footer.raw.trim();
    } else if (enabled && complete && hasBody) {
      if (footer.raw === undefined) status = "上轮预测标记不完整";
      else {
        const text = candidate(footer.raw);
        pending = userVoice(text);
        if (!pending) status = text ? "上轮建议无法转换，已跳过" : "上轮建议被过滤";
        else status = pending === text ? "上轮已生成建议" : "上轮已转为用户口吻";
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
