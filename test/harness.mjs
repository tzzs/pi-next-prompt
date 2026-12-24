import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { getKeybindings } from "@earendil-works/pi-tui";
import install from "../pi-next-prompt.ts";

// Never read or overwrite preferences from a developer's real Pi profile.
const testDir = mkdtempSync(join(tmpdir(), "pi-next-prompt-"));
process.env.PI_CODING_AGENT_DIR = testDir;
after(() => rmSync(testDir, { recursive: true, force: true }));

for (const key of ["PI_NEXT_PROMPT_MODE", "PI_NEXT_PROMPT_MODEL", "PI_NEXT_PROMPT_TIMEOUT_MS", "PI_NEXT_PROMPT_RECAP", "PI_NEXT_PROMPT_CACHE"]) delete process.env[key];

const answer = "已添加解析函数。";
const suggestion = "给解析函数补上单元测试，覆盖空字符串。";
const user = text => ({ text, role: "user" });
const marker = raw => "<!--pi-next:" + raw + "-->";
const structured = value => marker(JSON.stringify(value));
const tag = text => structured(user(text));
const tagged = answer + "\n" + tag(suggestion);
function assistant(text, stopReason = "stop") {
  return {
    role: "assistant", stopReason, content: [{ type: "text", text }],
    provider: "local", model: "stub", usage: { totalTokens: 30 },
  };
}

function harness({ mode = "tui", otherEditor = false, preset, modelRegistry, sessionManager } = {}) {
  const hooks = {}, commands = {}, submissions = [], notifications = [];
  let editor, transform, editorFactory, terminalInput;
  const widgets = new Map(), writes = [];
  install({
    on: (name, fn) => { hooks[name] = fn; },
    registerCommand: (name, cmd) => { commands[name] = cmd; },
    registerMarkdownTransformer(fn, options) {
      assert.deepEqual(options.messageTypes, ["assistant"]);
      transform = fn;
    },
  });
  const ctx = {
    mode, isIdle: () => true, hasPendingMessages: () => false,
    model: { provider: "local", id: "stub" }, sessionManager,
    get modelRegistry() { return modelRegistry ?? assert.fail("Inline must not call a model"); },
    ui: {
      onTerminalInput(fn) {
        terminalInput = fn;
        return () => { terminalInput = undefined; };
      },
      setWidget: (key, lines) => lines ? widgets.set(key, lines) : widgets.delete(key),
      getEditorComponent: () => otherEditor ? () => {} : editorFactory,
      setEditorComponent(factory) {
        editorFactory = factory;
        const tui = { mode: "regular", terminal: { rows: 25, columns: 80, write: data => writes.push(data) }, requestRender() {} };
        editor = factory(tui, { borderColor: x => x }, getKeybindings());
        editor.focused = true;
        editor.onSubmit = text => submissions.push(text);
      },
      theme: { fg: (color, text) => color === "dim" ? "\x1b[2m" + text + "\x1b[22m" : text },
      notify: text => notifications.push(text),
    },
  };
  const emit = (name, payload = {}) => hooks[name](payload, ctx);
  emit("session_start");
  if (preset && editor) {
    void commands.predict.handler(preset, ctx);
    notifications.length = 0;
  }
  function begin(extra = {}) {
    const input = { messageType: "user", prompt: "请添加解析函数",
      systemPromptOptions: { sections: { other: "keep" } }, systemPrompt: "base", ...extra };
    const out = emit("before_agent_start", input);
    emit("agent_start");
    return out?.systemPrompt ?? input.systemPromptOptions.sections.pi_next_prompt;
  }
  const finish = message => emit("message_end", { message })?.message ?? message;
  const settle = (aborted = false) => emit("agent_settled", { aborted });
  function reply(message = assistant(tagged)) {
    begin();
    const result = finish(message);
    settle();
    return result;
  }
  return { editor, ctx, emit, begin, finish, settle, reply, submissions, notifications,
    widgets, writes, terminal: data => terminalInput?.(data),
    recap: (arg = "") => commands.recap.handler(arg, ctx),
    stream: (text, isStreaming = true) => transform(text, { isStreaming }),
    command: arg => commands.predict.handler(arg, ctx),
    complete: prefix => commands.predict.getArgumentCompletions(prefix),
    completeRecap: prefix => commands.recap.getArgumentCompletions(prefix),
    visible: (width = 80) => editor.render(width).join("\n").includes("[Tab/→]"),
  };
}

export { answer, suggestion, user, marker, structured, tag, tagged, assistant, harness };
