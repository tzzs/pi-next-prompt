# Pi Next Prompt · 下一句预测

[English](./README.md) · **简体中文**

Pi Next Prompt 是 [Pi 编程助手](https://pi.dev/) 的终端扩展。Pi 回复结束后，空输入框里会以灰字显示你接下来可能想发的消息。按 **Tab** 或 **右方向键 →** 填入整句，修改后按 **Enter** 发送。按 **Esc** 或直接打字即可忽略建议。

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

**默认开启 Smart 模式。** 每轮完整回复后，插件可能**额外发起一次模型请求并产生费用**。用 `/predict inline` 可以随原回复生成建议，用 `/predict off` 可以关闭预测。

![Pi 英文演示。用户按右方向键接受关于保留 CSV 首行的建议，补充使用 Python 的要求后按 Enter 发送，再按 Esc 忽略下一条建议。](./assets/demo.gif)

*Pi 终端实录，回复由本地脚本模拟。右方向键高亮时，灰色建议变成可以编辑的草稿。*

## 快速验证

1. 安装或更新后启动 Pi，已有会话执行 `/reload`。
2. 输入 `/predict test` 查看本地预览，这一步不调用模型。试着按 **Tab** 或 **→** 填入，再编辑草稿。
3. 正常提问，保持输入框空白。等回复、工具调用和重试全部结束后，可能会出现一条灰字建议。接受前，建议不会进入草稿，**直接按 Enter 不会发送灰字**。

已在 Pi 1.11.0 的普通和全屏终端中测试。运行时依赖由 Pi 提供。打印模式和 RPC 模式不会启动预测。

## 选择模式

| 命令 | 行为 | 额外预测请求 |
| --- | --- | --- |
| `/predict smart` 或 `/predict on` | 回复结束后在后台独立预测，默认跟随当前对话模型 | 每轮最多一次 |
| `/predict inline` | 让当前模型随回复附带一条隐藏建议 | 无 |
| `/predict strong` | 在 inline 的基础上，给发出的用户消息副本增加格式提醒 | 无 |
| `/predict off` | 取消正在进行的预测并关闭功能 | 无 |

`/predict` 显示当前模式和最近一次结果。smart 模式还会显示目标模型、插件加载以来尝试发起的预测次数，以及模型返回的最近一次 token 用量和缓存读取量。`/predict test` 用于本地预览。命令设置在重新加载或重启后恢复为启动配置。

### 单独选择预测模型

输入 `/predict model` 查看当前预测模型。输入 `/predict model` 再加一个空格，可以从 Pi 已配置的模型中补全。比如你在 Pi 中配置了名为 `local` 的提供商和名为 `small` 的模型，可以使用 `/predict model local/small`。用 `/predict model current` 恢复跟随当前对话模型。

这个选择只影响 smart 预测，不会切换主对话模型。如果指定其他提供商，下面说明的最近对话文本会发给该提供商。模型不可用时跳过预测，不会自动改用其他模型。

要更改启动默认值，在启动 Pi 前设置环境变量。

| 环境变量 | 默认值 | 可选值 |
| --- | --- | --- |
| `PI_NEXT_PROMPT_MODE` | `smart` | `smart`、`inline`、`strong`、`off` |
| `PI_NEXT_PROMPT_MODEL` | `current` | `current` 或 `提供商/模型ID`，模型 ID 本身可以包含斜杠 |
| `PI_NEXT_PROMPT_TIMEOUT_MS` | `15000` | 1000 到 120000 毫秒，包含最初的等待时间 |

例如用 `PI_NEXT_PROMPT_MODE=inline pi` 启动，这次使用 Pi 就不会产生额外的预测请求。旧变量 `PI_PREDICT_MODEL` 仍然忽略。

## 预测过程、费用和隐私

**smart** 保持主对话的系统提示词、用户消息、流式回复和历史记录不变。成功回复后先等 180 毫秒，再检查会话和输入框。适合预测时，插件通过 Pi 的模型接口发起一次独立请求，不提供工具。模型在同一次请求中判断回复类型，并参考最近几轮用户的表达习惯预测具体的请求或追问。被标记为需要决策或对话结束的回复不会生成草稿。如果助手提出可以做某件事，预测任务要求转成用户发给助手的请求，并保留前提、时间和范围。没有明确下一步时，模型可以不给建议。

- 输入限于独立预测指令和当前分支最近最多四轮完整问答。每轮用户消息最多取 600 个字符，助手正文最多取 1,200 个字符，过长时保留开头和结尾。不复制主系统提示词、隐藏推理、工具调用、工具结果、图片块或未提交的草稿。已经粘贴在消息里或被最终回复引用的文本仍可能包含在内。
- 检出常见密钥或密码格式时，跳过该轮和更早的内容。敏感信息检测有局限，处理敏感对话时建议关闭预测。
- 打字、粘贴、切换模型或开始新任务时，插件会取消正在进行的预测，丢弃迟到的结果。提供商仍可能对已开始的计算收费。插件请求最多 192 个输出 token，并将重试次数设为 0，实际支持情况取决于提供商。
- 每条消息都单独标明说话人。模型参考中文或英文示例，按用户的语言起草请求。对于模型归为普通提议的草稿，插件还会检查常见的中英文推送、发布和部署用语。这个检查可能漏掉其他表达，也可能拦住无风险的请求。
- 预测请求使用独立缓存标识和固定提示前缀，便于支持缓存的服务复用相邻预测的相同部分。无法保证命中缓存，也不保证与主对话共享缓存。未接受的建议不会写入 Pi 会话历史。

**inline 和 strong** 在主请求中加入说明，让模型随回复输出一条 JSON 注释，例如 `<!--pi-next:{"text":"怎么保留第一行？","role":"user"}-->`。插件在流式显示时隐藏识别到的标记，在 Pi 保存回复前将其移除。如果模型将建议标为助手提议，需要在同一条注释中提供用户版改写。附加内容会消耗本轮 token，也可能影响回复格式或缓存。严格输出任务可使用 smart 或关闭预测。

所有模式都由模型决定具体措辞。插件检查格式，过滤命令开头、控制字符、占位符和过长的文本，不用本地句式表改写口吻。**发送前请核对草稿**，模型仍有可能误判说话人、遗漏条件或把需要确认的操作当作普通请求。

## 安装与升级

| 操作 | 命令 |
| --- | --- |
| 仅本次试用 | `pi -e git:github.com/tzzs/pi-next-prompt` |
| 仅安装到当前项目 | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| 更新 Git 安装 | `pi update git:github.com/tzzs/pi-next-prompt` |
| 固定使用 0.5.1 | `pi install git:github.com/tzzs/pi-next-prompt@v0.5.1` |
| 卸载 | `pi remove git:github.com/tzzs/pi-next-prompt` |

也可以下载 [pi-next-prompt.ts](./pi-next-prompt.ts)，在所在目录运行 `pi -e ./pi-next-prompt.ts`，或放入 `~/.pi/agent/extensions/` 长期使用。已下载整个仓库时，可在其上级目录执行 `pi install ./pi-next-prompt`。从单文件切换到 Git 安装前，请将用户或项目扩展目录中的旧副本移出，避免重复加载。

## 常见问题

- **看不到灰字**　先运行 `/predict test`。若能看到 `[Tab/→]`，按 Esc 取消，正常提问一次。等预测完成后再输入 `/predict` 查看原因，过早打字会取消预测。已有草稿、补全菜单打开、有排队消息、回答中止或建议在当前宽度下超过三行时，都会跳过显示。
- **没有合适的建议**　模型可以选择留空。格式无效或建议被过滤时，插件也会保持空白。后台预测失败或超时可通过 `/predict model` 检查模型，切换到较快的模型，或增加超时时间。
- **未收到预测标记**　这是 inline 模式的提示。可尝试 `/predict strong` 或 `/predict smart`。模型可能省略标记或输出错误格式。
- **本地预览也不显示**　确认插件只加载了一份，且 Pi 默认编辑器可用。其他扩展接管编辑器时插件会跳过预测。旧版 Pi 可能缺少所需接口。

## 开发与验证

在项目根目录使用 Node.js 24 执行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm test
```

安装 Python 3 和 `pexpect` 的 Unix 系统还可以运行 `npm run test:terminal`。测试使用真实 Pi 普通和全屏终端、临时会话及本地模拟服务，检查请求次数、取消、快捷键和保存的消息，无需真实 API 密钥。

[问题反馈](https://github.com/tzzs/pi-next-prompt/issues) · [问题标签](https://github.com/tzzs/pi-next-prompt/labels) · [Pi 扩展文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [更新记录](./CHANGELOG.md) · [MIT 许可证](./LICENSE)

GitHub 相关话题 · [pi-coding-agent](https://github.com/topics/pi-coding-agent) · [pi-extension](https://github.com/topics/pi-extension) · [prompt-suggestions](https://github.com/topics/prompt-suggestions) · [ghost-text](https://github.com/topics/ghost-text)
