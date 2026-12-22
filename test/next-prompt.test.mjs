import test from "node:test";
import assert from "node:assert/strict";
import { CURSOR_MARKER, getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import install from "../pi-next-prompt.ts";

const answer = "已添加解析函数。";
const suggestion = "给解析函数补上单元测试，覆盖空字符串。";
const tag = text => "<!--pi-next:" + text + "-->";
const tagged = answer + "\n" + tag(suggestion);
function assistant(text, stopReason = "stop") {
  return {
    role: "assistant", stopReason, content: [{ type: "text", text }],
    provider: "local", model: "stub", usage: { totalTokens: 30 },
  };
}

function setup({ mode = "tui", otherEditor = false } = {}) {
  const hooks = {}, commands = {}, submissions = [], notifications = [];
  let editor, transform;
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
    get modelRegistry() { assert.fail("Prediction must not call a model"); },
    ui: {
      getEditorComponent: () => otherEditor ? () => {} : undefined,
      setEditorComponent(factory) {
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
    visible: (width = 80) => editor.render(width).join("\n").includes("[Tab]"),
  };
}

test("one stable instruction, original sections and forced prompts preserved", () => {
  const h = setup();
  const opts = { sections: { other: "keep" } };
  const instruction = h.begin({ systemPromptOptions: opts });
  assert.match(instruction, /<!--pi-next:/);
  assert.equal(opts.sections.other, "keep");
  assert.equal(h.begin(), instruction);
  assert.equal(h.begin({ systemPromptOptions: { forceSystemPrompt: "base" } }), "base\n\n" + instruction);
});

test("every partial trailer stays hidden in streaming Markdown only", () => {
  const h = setup();
  h.begin();
  for (const marker of [tag(suggestion), "<!-- pi-next: 试试这个 -->"]) {
    for (let i = 1; i <= marker.length; i++) {
      assert.equal(h.stream(answer + "\r\n" + marker.slice(0, i)), answer);
    }
  }
  assert.equal(h.stream(tagged, false), tagged);
  assert.equal(h.stream(answer + "\n<!-- real comment -->"), answer + "\n<!-- real comment -->");
  assert.equal(h.stream(tag(suggestion)), "");
});

test("message_end returns clean history without mutating the original or losing metadata", () => {
  const h = setup();
  h.begin();
  const raw = assistant(tagged);
  raw.content[0].textSignature = "id";
  raw.content.unshift({ type: "thinking", thinking: "unchanged" });
  const clean = h.finish(raw);
  assert.equal(clean.content[1].text, answer);
  assert.equal(clean.content[1].textSignature, "id");
  assert.deepEqual(clean.content[0], raw.content[0]);
  assert.equal(raw.content[1].text, tagged);
  assert.equal(clean.usage, raw.usage);
  assert.equal(h.visible(), false);
  h.settle();
  assert.ok(h.visible());
});

test("a separate metadata text block is removed; Tab fills draft, Enter sends", () => {
  const h = setup();
  const raw = assistant(answer);
  raw.content.push({type: "text", text: tag(suggestion)});
  assert.deepEqual(h.reply(raw), assistant(answer));
  const lines = h.editor.render(80);
  assert.ok(lines.some(line => line.includes(CURSOR_MARKER) && line.includes("\x1b[2m" + suggestion)));
  assert.equal(h.editor.getText(), "");
  assert.equal(h.editor.getExpandedText(), "");
  h.editor.handleInput("\t");
  assert.deepEqual(h.submissions, []);
  assert.equal(h.editor.getText(), suggestion);
  assert.equal(h.visible(), false);
  h.editor.handleInput("\r");
  assert.deepEqual(h.submissions, [suggestion]);
});

test("Esc, typing and Enter cannot submit an unaccepted ghost", () => {
  for (const key of ["\x1b", "好", "\r"]) {
    const h = setup();
    h.reply();
    assert.ok(h.visible());
    h.editor.handleInput(key);
    assert.equal(h.editor.getText(), key === "好" ? "好" : "");
    assert.equal(h.visible(), false);
    assert.ok(h.submissions.every(text => text === ""));
  }
});

test("no tag, inline examples and fenced examples keep the original answer verbatim", () => {
  const h = setup();
  for (const text of [answer, "answer <html>", "a " + tag("x"), tag("x") + " is a comment",
    "~~~html\n" + tag("example") + "\n~~~", "    " + tag("example"), "{}", ""]) {
    const raw = assistant(text);
    assert.equal(h.reply(raw), raw);
    assert.equal(h.visible(), false);
  }
});

test("suppress unsafe, incomplete, long and skipped suggestions without another request", () => {
  const h = setup();
  for (const footer of ["!echo hello", "/exit", "@path", "用户：继续", "a\x1b[0m", "a\u202Eb",
    "SKIP", "TEXT", "密码：example", "a".repeat(81), ""].map(tag).concat(["<!--pi-next:half"])) {
    const clean = h.reply(assistant(answer + "\n" + footer));
    assert.equal(clean.content[0].text, answer);
    assert.equal(h.visible(), false);
  }
});

test("aborted, truncated, failed, tool and empty responses cannot supply suggestions", () => {
  const h = setup();
  for (const reason of ["length", "error", "toolUse", "aborted"]) {
    assert.equal(h.reply(assistant(tagged, reason)).content[0].text, answer);
    assert.equal(h.visible(), false);
  }
  const raw = assistant(tagged);
  raw.content.push({ type: "toolCall", name: "read", id: "a", arguments: {} });
  assert.deepEqual(h.reply(raw).content[1], raw.content[1]);
  assert.equal(h.visible(), false);
  h.reply(assistant(tag("only metadata")));
  assert.equal(h.visible(), false);
  h.begin();
  h.finish(assistant(tagged));
  h.settle(true);
  assert.equal(h.visible(), false);
});

test("retries, tool continuations and session changes invalidate old candidates", () => {
  for (const action of ["session_tree", "model_select", "agent_start", "session_shutdown", "user", "toolResult", "final"]) {
    const h = setup();
    h.begin();
    h.finish(assistant(tagged));
    if (action === "final") h.finish(assistant("done"));
    else if (action === "user" || action === "toolResult") h.finish({ role: action, content: [] });
    else h.emit(action);
    h.settle();
    assert.equal(h.visible(), false);
  }
});

test("existing draft, busy session or queued follow-up takes priority", () => {
  for (const state of ["draft", "busy", "queue"]) {
    const h = setup();
    h.begin();
    h.finish(assistant(tagged));
    if (state === "draft") h.editor.setText("我的草稿");
    if (state === "busy") h.ctx.isIdle = () => false;
    if (state === "queue") h.ctx.hasPendingMessages = () => true;
    h.settle();
    assert.equal(h.visible(), false);
    if (state === "draft") assert.equal(h.editor.getText(), "我的草稿");
    h.editor.setText("");
    assert.equal(h.visible(), false);
  }
});

test("CJK fits narrow screens; invisible suggestions cannot be accepted", () => {
  const h = setup();
  h.reply();
  assert.ok(h.visible(24));
  for (let width = 12; width < 100; width++) {
    assert.ok(h.editor.render(width).every(row => visibleWidth(row) <= width), "width " + width);
  }
  assert.equal(h.visible(12), false);
  h.editor.handleInput("\t");
  assert.equal(h.editor.getText(), "");
});

test("no opt-in instruction outside the terminal, for a competing editor, custom turns or sensitive input", () => {
  for (const config of [{ mode: "rpc" }, { mode: "print" }, { otherEditor: true }]) {
    const h = setup(config);
    assert.equal(h.editor, undefined);
    assert.equal(h.begin(), undefined);
  }
  const h = setup();
  assert.equal(h.begin({ messageType: "custom" }), undefined);
  assert.equal(h.begin({ prompt: "api_key=example" }), undefined);
  assert.equal(h.begin({ prompt: "原样输出 " + tag("example") }), undefined);
  const literal = assistant(tag("example"));
  assert.equal(h.finish(literal), literal);
});

test("off disables prompt injection and editing, including when changed during a reply", async () => {
  const h = setup();
  h.begin();
  await h.command("off");
  assert.equal(h.finish(assistant(tagged)).content[0].text, answer);
  h.settle();
  assert.equal(h.visible(), false);
  assert.equal(h.begin(), undefined);
  assert.equal(h.stream(tagged), tagged);
  const original = assistant(tagged);
  assert.equal(h.finish(original), original);
  await h.command("on");
  h.reply();
  assert.ok(h.visible());
  await h.command("off");
  assert.equal(h.visible(), false);
});
