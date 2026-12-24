import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harness } from "./harness.mjs";

const path = join(process.env.PI_CODING_AGENT_DIR, "pi-next-prompt.json");
const modelRegistry = {
  find: (provider, id) => provider === "custom" && id === "a/b" ? { provider, id } : undefined,
};
const start = () => harness({ modelRegistry });
async function status(h) {
  await h.command("");
  return h.notifications.at(-1);
}

test("fresh installs and reset use Smart, current, cache on and instant without overwriting old opt-outs", async () => {
  const fresh = start();
  const initial = await status(fresh);
  assert.match(initial, /smart.*local\/stub.*跟随当前/);
  assert.match(initial, /instant.*前缀复用开启/);
  assert.equal(existsSync(path), false);

  const previous = { mode: "smart", model: "current", cache: false, recap: "off" };
  writeFileSync(path, JSON.stringify(previous), { mode: 0o600 });
  const upgraded = start();
  assert.match(await status(upgraded), /自动回顾已关闭.*前缀复用关闭/);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), previous);
  await upgraded.command("reset");
  assert.equal(await status(upgraded), initial);
  assert.equal(existsSync(path), false);
});

test("environment opt-outs override both built-in and saved settings", async t => {
  const h = start();
  await h.command("save");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")),
    { mode: "smart", model: "current", cache: true, recap: "instant" });
  process.env.PI_NEXT_PROMPT_RECAP = "0";
  process.env.PI_NEXT_PROMPT_CACHE = "0";
  t.after(() => {
    delete process.env.PI_NEXT_PROMPT_RECAP;
    delete process.env.PI_NEXT_PROMPT_CACHE;
  });
  const overridden = start();
  assert.match(await status(overridden), /自动回顾已关闭.*前缀复用关闭/);
  await overridden.command("reset");
  assert.match(await status(overridden), /自动回顾已关闭.*前缀复用关闭/);
  assert.equal(existsSync(path), false);
});

test("save and reset round-trip only explicit preferences, with environment precedence", async t => {
  const h = start();
  assert.ok(h.complete("sa").some(x => x.value === "save"));
  assert.ok(h.complete("res").some(x => x.value === "reset"));
  assert.deepEqual(h.completeRecap("a").map(x => x.value), ["away"]);
  assert.deepEqual(h.completeRecap("re").map(x => x.value), ["refresh"]);
  await h.command("model custom/a/b");
  await h.command("cache on");
  await h.recap("on");
  await h.command("off");
  assert.equal(existsSync(path), false);
  assert.match(await status(h), /离开后回顾已开启/);
  await h.command("save");
  const prefs = { mode: "off", model: "custom/a/b", cache: true, recap: "away" };
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), prefs);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  await h.command("smart");
  await h.recap("instant");
  assert.match(await status(h), /与已保存的配置不同/);
  const loaded = start();
  const current = await status(loaded);
  assert.match(current, /关闭下一句预测.*custom\/a\/b/);
  assert.match(current, /away.*指定模型仅用最近问答/);
  assert.match(current, /配置已保存/);
  assert.equal(loaded.writes[0], "\x1b[?1004h");
  const env = { MODE: "inline", MODEL: "current", CACHE: "0", RECAP: "instant", TIMEOUT_MS: "1250" };
  for (const [key, val] of Object.entries(env)) process.env["PI_NEXT_PROMPT_" + key] = val;
  t.after(() => { for (const key of Object.keys(env)) delete process.env["PI_NEXT_PROMPT_" + key]; });
  const overridden = start();
  const effective = await status(overridden);
  assert.match(effective, /inline.*local\/stub/);
  assert.match(effective, /instant.*已暂停.*前缀复用关闭/);
  assert.match(effective, /1250 ms/);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), prefs);
  await overridden.command("reset");
  assert.equal(existsSync(path), false);
  assert.match(await status(overridden), /inline.*local\/stub/);
});

test("corrupt preferences and unknown models never enable sharing or overwrite saved settings", async () => {
  for (const raw of ["{invalid", '{"cache":true,"model":"x/y","mode":"smart","recap":true}']) {
    writeFileSync(path, raw);
    const h = start();
    assert.match(h.notifications.at(-1), /未能读取/);
    assert.match(await status(h), /自动回顾已关闭.*前缀复用关闭/);
    await h.command("model unknown/id");
    await h.command("save");
    assert.match(h.notifications.at(-1), /未保存/);
    assert.equal(readFileSync(path, "utf8"), raw);
    await h.command("reset");
    assert.equal(existsSync(path), false);
  }
});

test("away environment alias survives reset and prediction settings never change the alias", async t => {
  process.env.PI_NEXT_PROMPT_RECAP = "away";
  t.after(() => { delete process.env.PI_NEXT_PROMPT_RECAP; });
  const h = start();
  await h.command("off");
  assert.match(await status(h), /离开后回顾已开启/);
  await h.recap("off");
  await h.command("save");
  await h.command("reset");
  assert.match(await status(h), /离开后回顾已开启/);
  assert.deepEqual(h.writes, ["\x1b[?1004h", "\x1b[?1004l", "\x1b[?1004h"]);
});
