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
  assert.match(instruction, /user.+to the assistant/i);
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

test("both modes turn assistant offers into editable requests and leave history clean", async () => {
  for (const mode of ["on", "strong"]) {
    const h = setup();
    await h.command(mode);
    for (const [offer, request] of [
      ["要不要我跟进修复并在提交后重跑测试？", "帮我跟进修复并在提交后重跑测试。"],
      ["需要我帮你更新文档吗？", "帮我更新文档。"],
      ["要不要我再帮你跑一遍测试？", "帮我再跑一遍测试。"],
      ["你希望我继续吗？", "请继续。"],
      ["“我可以帮你检查日志。”", "帮我检查日志。"],
      ["如果你愿意，我可以继续排查。", "帮我继续排查。"],
      ["需要我把结果发给你吗？", "请把结果发给我。"],
      ["要不要我给你写个示例？", "帮我写个示例。"],
      ["Would you like me to run the tests?", "Please run the tests."],
      ["Do you want me to continue?", "Please continue."],
      ["Shall I fix this?", "Please fix this."],
      ["I can run the tests for you.", "Please run the tests."],
      ["If you'd like, I can run it.", "Please run it."],
      ["I can help you check your logs.", "Please help me check my logs."],
      ["Would you like me to show you your-config.yml?", "Please show me your-config.yml."],
    ]) {
      h.begin();
      const raw = answer + "\n" + tag(offer);
      assert.equal(h.stream(raw), answer);
      assert.deepEqual(h.finish(assistant(raw)), assistant(answer));
      assert.equal(h.visible(), false);
      h.settle();
      assert.ok(h.visible(), offer);
      assert.equal(h.editor.getText(), "");
      await h.command("");
      assert.match(h.notifications.at(-1), /已转为用户口吻/);
      h.editor.handleInput("\t");
      assert.equal(h.editor.getText(), request, offer);
      assert.deepEqual(h.submissions, []);
      h.editor.setText("");
    }
  }
});

test("ambiguous offers, non-actions and unsafe or oversized rewrites stay out of the draft", () => {
  for (const text of [
    "用户可能想知道测试结果。", "The user might ask for logs.", "How can I help you?",
    "你希望我做什么？", "需要我帮你吗？", "要不要我先改代码还是先跑测试？",
    "Would you like me to run tests or edit the code?", "Shall I /exit?", "要不要我!echo hello？",
    "需要我帮你保存密码：example 吗？", "Let me " + "a".repeat(73),
  ]) {
    const h = setup();
    assert.deepEqual(h.reply(assistant(answer + "\n" + tag(text))), assistant(answer));
    assert.equal(h.visible(), false, text);
    h.editor.handleInput("\t");
    assert.equal(h.editor.getText(), "");
  }
});

test("user requests and questions keep their wording through Tab and Enter", () => {
  for (const prompt of [
    "等修复提交后，帮我再跑一遍测试。", "你能帮我检查一下吗？", "我应该怎么验证？",
    "需要我提供哪些日志？", "我可以给你发日志吗？", "需要我们改配置吗？", "可以直接跑测试吗？",
    "Can you run the tests for me?", "How can I reproduce this?", "Should I update Pi?",
    "Let me know when the tests finish.",
  ]) {
    const h = setup();
    h.reply(assistant(answer + "\n" + tag(prompt)));
    assert.ok(h.visible(), prompt);
    h.editor.handleInput("\t");
    assert.equal(h.editor.getText(), prompt);
    assert.deepEqual(h.submissions, []);
    h.editor.handleInput("\r");
    assert.deepEqual(h.submissions, [prompt]);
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
    "SKIP", "TEXT", "我的追问", "my follow-up question", "密码：example", "a".repeat(81), ""].map(tag).concat(["<!--pi-next:half"])) {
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

test("model variations at the start or after punctuation work in the stream and in history", () => {
  for (const text of [
    answer + tag(suggestion),
    answer + "   <!-- PI-NEXT ：" + suggestion + "-->",
    answer + "\r\n<!-- Pi-Next : " + suggestion + " -->",
    tag(suggestion) + "\n" + answer,
  ]) {
    const h = setup();
    h.begin();
    assert.equal(h.stream(text), answer);
    assert.deepEqual(h.finish(assistant(text)), assistant(answer));
    h.settle();
    assert.ok(h.visible());
    h.editor.handleInput("\t");
    assert.equal(h.editor.getText(), suggestion);
  }
  const h = setup();
  h.begin();
  const fence = "```html\n" + tagged;
  assert.equal(h.stream(fence), fence);
  const original = assistant(fence);
  assert.equal(h.finish(original), original);
  assert.equal(h.begin({ prompt: "<!-- PI-NEXT ：example-->" }), undefined);
});

test("local preview never submits, changes the last result or replaces a draft", async () => {
  const h = setup();
  h.reply(assistant(answer));
  await h.command("test");
  assert.ok(h.visible());
  assert.equal(h.editor.getText(), "");
  h.editor.handleInput("\x1b");
  assert.equal(h.visible(), false);
  await h.command("");
  assert.match(h.notifications.at(-1), /未收到预测标记/);
  await h.command("test");
  assert.ok(h.visible());
  h.editor.handleInput("\t");
  assert.match(h.editor.getText(), /本地预览/);
  assert.deepEqual(h.submissions, []);
  h.editor.setText("自己的草稿");
  await h.command("test");
  assert.equal(h.visible(), false);
  assert.equal(h.editor.getText(), "自己的草稿");
  h.editor.setText("");
  await h.command("off");
  await h.command("test");
  assert.equal(h.visible(), false);
});

test("status distinguishes missing, filtered and incomplete metadata from editor state", async () => {
  const h = setup();
  for (const [raw, result] of [
    [answer, /未收到预测标记/],
    [tag("TEXT") + "\n" + answer, /建议被过滤/],
    [answer + "\n" + tag("..."), /建议被过滤/],
    [answer + "\n<!--pi-next:abc", /预测标记不完整/],
    [tagged, /已生成建议/],
  ]) {
    assert.deepEqual(h.reply(assistant(raw)), assistant(answer));
    await h.command("");
    assert.match(h.notifications.at(-1), result);
    assert.ok(!h.notifications.at(-1).includes(suggestion));
  }
  h.editor.setText("draft");
  h.reply();
  await h.command("");
  assert.match(h.notifications.at(-1), /输入框已占用/);
});

test("strong mode only appends a temporary hint to the latest eligible user turn", async () => {
  const h = setup();
  const user = { role: "user", content: [{ type: "text", text: "怎么写测试？" }] };
  const messages = [assistant(answer), user];
  const backup = structuredClone(messages);
  const send = (list = messages) => h.emit("context", { messages: list })?.messages;
  h.begin();
  assert.equal(send(), undefined);
  await h.command("strong");
  h.begin();
  const changed = send();
  assert.deepEqual(messages, backup);
  assert.equal(changed[0], messages[0]);
  assert.deepEqual(changed[1].content.slice(0, -1), user.content);
  assert.match(changed[1].content.at(-1).text, /<!--pi-next:/);
  assert.match(changed[1].content.at(-1).text, /用户.*助手/);
  assert.equal(send(changed), undefined);
  assert.equal(send([...messages, { role: "toolResult", content: [] }]), undefined);
  assert.equal(send([{ role: "user", content: "password=example" }]), undefined);
  const en = send([{ role: "user", content: "Why?" }]);
  assert.match(en[0].content.at(-1).text, /<!--pi-next:/);
  assert.match(en[0].content.at(-1).text, /user.*assistant/i);
  h.settle();
  assert.equal(send(), undefined);
  h.begin({ prompt: "密码：example" });
  assert.equal(send(), undefined);
  await h.command("on");
  h.begin();
  assert.equal(send(), undefined);
});


test("an answer wrapped entirely in the marker stays readable and is never offered as a draft", async () => {
  const h = setup();
  const raw = "DictReader uses the first line as a header. Pass fieldnames to supply the column names yourself.";
  assert.deepEqual(h.reply(assistant(tag(raw))), assistant(raw));
  assert.equal(h.visible(), false);
  await h.command("");
  assert.match(h.notifications.at(-1), /保留为正文/);
});
