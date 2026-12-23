import assert from "node:assert/strict";
import { getKeybindings } from "@earendil-works/pi-tui";
import install from "../pi-next-prompt.ts";

for (const key of ["PI_NEXT_PROMPT_MODE", "PI_NEXT_PROMPT_MODEL", "PI_NEXT_PROMPT_TIMEOUT_MS"]) delete process.env[key];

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
  let editor, transform, editorFactory;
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
      getEditorComponent: () => otherEditor ? () => {} : editorFactory,
      setEditorComponent(factory) {
        editorFactory = factory;
        const tui = { terminal: { rows: 25, columns: 80 }, requestRender() {} };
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
    stream: (text, isStreaming = true) => transform(text, { isStreaming }),
    command: arg => commands.predict.handler(arg, ctx),
    complete: prefix => commands.predict.getArgumentCompletions(prefix),
    visible: (width = 80) => editor.render(width).join("\n").includes("[Tab/→]"),
  };
}

export { answer, suggestion, user, marker, structured, tag, tagged, assistant, harness };
