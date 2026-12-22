import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, renderFakeCursor, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const MARKER = "<!--pi-next:";
const INSTRUCTION = `Answer normally. Only after a final answer, when a clear follow-up is likely, append one separate last line:
${MARKER}TEXT-->
Replace TEXT with a short message the USER is likely to type next, in their language and style (max 80 characters).
Omit this line for tool calls, strict output formats, completed tasks or uncertainty. Never suggest commands, secrets, consent or decisions.`;

const SENSITIVE = /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}|\bBearer\s+\S+|(?:api[_-]?key|password|access[_-]?token|密钥|密码)["']?\s*[:=：]\s*\S/i;

function candidate(raw: string): string {
  const text = raw.trim().replace(/^(?:"(.*)"|“(.*)”)$/u, "$1$2").trim();
  if (!text || text === "TEXT" || [...text].length > 80 || SENSITIVE.test(text)) return "";
  // Model output is untrusted, including terminal escapes and bidi overrides.
  if (/[\p{Cc}\p{Zl}\p{Zp}\u200b\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text)) return "";
  if (/^(?:SKIP\b|NONE\b|[!/@`]|(?:user|assistant|用户|助手|建议)\s*[:：])/i.test(text)) return "";
  return text;
}

// Reserve only a standalone final line. Do not rewrite examples in the body.
function splitFooter(text: string, streaming: boolean) {
  const end = text.trimEnd();
  const start = end.lastIndexOf("\n") + 1;
  const line = end.slice(start).replace(/^ {0,3}/, "");
  if (!line.startsWith("<")) return;
  const markers = [MARKER, "<!-- pi-next:"];
  const prefix = markers.find(tag => line.startsWith(tag));
  // Tokens may split even the opening delimiter. Hide possible prefixes only while streaming.
  if (!prefix && !(streaming && markers.some(tag => tag.startsWith(line)))) return;
  const body = text.slice(0, start).replace(/\r?\n$/, "");
  const raw = prefix ? line.slice(prefix.length) : "";
  const close = raw.indexOf("-->");
  if (close >= 0 && close + 3 !== raw.length) return;
  return { body, suggestion: !streaming && close >= 0 ? candidate(raw.slice(0, close)) : "" };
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
    description: "下一句预测状态及开关  /predict [on|off]",
    handler: async (args, ctx) => {
      const mode = args.trim();
      if (!editor) return ctx.ui.notify("预测需要 Pi 终端的默认编辑器。", "warning");
      if (mode && mode !== "on" && mode !== "off") return ctx.ui.notify("用法  /predict [on|off]", "warning");
      if (mode) {
        enabled = mode === "on";
        clear();
        status = "等待下一轮回复";
      }
      ctx.ui.notify(enabled ? `下一句预测已开启 · 随回复生成 · ${status}` : "本次会话已关闭下一句预测。", "info");
    },
  });

  // Keep the instruction stable across turns so the provider can reuse its prompt cache.
  pi.on("before_agent_start", event => {
    clear();
    // Leave requests about the marker itself alone, including requests to print it verbatim.
    active = enabled && !!editor && event.messageType === "user" &&
      !SENSITIVE.test(event.prompt) && !/<!-- ?pi-next:/.test(event.prompt);
    if (!active) return;
    const options = event.systemPromptOptions;
    if (options.forceSystemPrompt !== undefined) {
      return { systemPrompt: event.systemPrompt + "\n\n" + INSTRUCTION };
    }
    options.sections.pi_next_prompt = INSTRUCTION;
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
    const blocks = message.content;
    const index = blocks.findLastIndex(b => b.type === "text" && b.text.trim().length > 0);
    const block = blocks[index];
    if (block?.type !== "text") return;
    const footer = splitFooter(block.text, false);
    if (!footer) return;

    const content = blocks.slice();
    if (footer.body) content[index] = { ...block, text: footer.body };
    else content.splice(index, 1);

    if (enabled && message.stopReason === "stop" && !content.some(b => b.type === "toolCall") &&
        content.some(b => b.type === "text" && b.text.trim())) {
      pending = footer.suggestion;
    }
    return { message: { ...message, content } };
  });

  // A turn may include tools, continuations and retries. Only offer the last successful result.
  pi.on("agent_settled", (event, ctx) => {
    const text = pending;
    pending = "";
    active = false;
    if (!enabled || !editor) return;
    if (event.aborted || !editor.available() || !ctx.isIdle() || ctx.hasPendingMessages()) {
      status = "上轮跳过预测";
      return;
    }
    status = text ? "上次已生成建议" : "上轮没有合适的建议";
    if (text) editor.show(text);
  });
}
