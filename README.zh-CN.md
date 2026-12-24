# Pi Next Prompt · 下一句预测与会话回顾

[English](./README.md) · **简体中文**

Pi Next Prompt 是 [Pi 编程助手](https://pi.dev/) 的终端扩展。Pi 回复结束后，空输入框里会以灰字显示你接下来可能想发的消息。按 **Tab** 或 **右方向键 →** 填入整句，修改后按 **Enter** 发送。按 **Esc** 或直接打字即可忽略建议。离开一段时间后，用 **`/recap`** 查看当前目标、进度和下一步。

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

**默认开启 Smart 模式。** 每轮完整回复后，插件可能**额外发起一次模型请求并产生费用**。用 `/recap instant` 可以让这次请求同时生成回顾和建议。用 `/predict inline` 可以随原回复生成建议，用 `/predict off` 可以关闭预测。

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
| `/predict off` | 取消正在进行的预测并关闭建议，暂停即时回顾 | 无 |

`/predict` 显示当前模式和最近一次结果。smart 模式还会显示目标模型、插件加载以来尝试发起的预测次数，以及模型返回的最近一次 token 用量和缓存读取量。`/predict test` 用于本地预览。命令设置在重新加载或重启后恢复为启动配置。

### 单独选择预测模型

输入 `/predict model` 查看当前预测模型。输入 `/predict model` 再加一个空格，可以从 Pi 已配置的模型中补全。比如你在 Pi 中配置了名为 `local` 的提供商和名为 `small` 的模型，可以使用 `/predict model local/small`。用 `/predict model current` 恢复跟随当前对话模型。

这个选择适用于 Smart 预测和即时回顾，不会切换主对话模型。如果指定其他提供商，下面说明的最近对话文本会发给该提供商。模型不可用时跳过本次请求，不会自动改用其他模型。

要更改启动默认值，在启动 Pi 前设置环境变量。

| 环境变量 | 默认值 | 可选值 |
| --- | --- | --- |
| `PI_NEXT_PROMPT_MODE` | `smart` | `smart`、`inline`、`strong`、`off` |
| `PI_NEXT_PROMPT_MODEL` | `current` | `current` 或 `提供商/模型ID`，模型 ID 本身可以包含斜杠 |
| `PI_NEXT_PROMPT_CACHE` | `0` | `1` 允许 Smart 复用主会话前缀 |
| `PI_NEXT_PROMPT_RECAP` | `0` | `0` 仅手动回顾，`1` 离开后回顾，`instant` 随 Smart 预测即时回顾 |
| `PI_NEXT_PROMPT_TIMEOUT_MS` | `15000` | 预测或回顾请求的超时，1000 到 120000 毫秒，包含预测前的短暂等待 |

例如用 `PI_NEXT_PROMPT_MODE=inline pi` 启动，这次使用 Pi 就不会产生额外的预测请求。旧变量 `PI_PREDICT_MODEL` 仍然忽略。

## 会话回顾

| 命令 | 行为 |
| --- | --- |
| `/recap` | 立即用主会话模型生成一两句话，显示在输入框上方，最多 400 个字符 |
| `/recap instant` | 每次 Smart 预测时一并生成即时回顾 |
| `/recap on` | 切换到离开后回顾，从下一轮起生效 |
| `/recap off` | 关闭自动回顾，保留手动调用，这是默认设置 |
| `/recap status` | 查看回顾模式、最近状态和可用的缓存读取量 |

**即时回顾**从第一轮符合条件的回复开始。回复结束后，Smart 在同一次后台请求中生成回顾和下一句建议，分别检查两项内容。即使建议被过滤，也能显示通过检查的回顾。离开终端后不会再定时请求。切换到 inline、strong 或 off 会暂停即时回顾，回到 Smart 后恢复。

**离开后回顾**需要当前分支有至少三轮可用的完整问答、最后一轮结束满三分钟、终端失焦、输入框空白、会话空闲，且主请求满足下述缓存条件。每轮最多触发一次。切回终端会取消尚未完成的离开后回顾。手动回顾和离开后回顾在 `/predict off` 下仍可使用，每次可能产生一次额外的模型请求费用。

回顾显示在输入框上方，不写入会话历史。按 **Tab** 或 **→** 只会填入下一句建议。输入文字或开始新任务会清除回顾。

## 复用主会话缓存

`/predict cache on` 允许 Smart 在 `/predict model current` 下尝试复用主会话前缀，即时回顾沿用此设置。`/predict cache off` 恢复默认的短文本请求。`/predict cache` 查看开关，`/predict` 查看上次实际使用的路径和模型报告的缓存读取量。离开后回顾和手动回顾的前缀复用由 `/recap on` 单独授权。两个开关默认都关闭。

- 目前仅支持 Pi 的 `anthropic-messages` 接口。需要原请求带消息缓存断点，回复报告了缓存读取或写入，并且会话、分支、模型、提供商和地址仍匹配。超过预计缓存时长的 90%、检测到常见密钥、存在服务端工具或使用固定推理预算时会跳过复用。
- **启用后，插件会在内存中临时保留并可能向原模型重发完整请求前缀**，可能包含系统提示、工具定义、历史工具结果、推理块和图片。插件保留 Pi 的原始缓存断点，在其后附加最新回复正文及临时指令。插件不会执行返回的工具调用。处理敏感对话时请关闭两个开关。
- 独立请求不会重新执行其他扩展的 `before_provider_request` 钩子。在本扩展之后运行的脱敏逻辑只能修改后续发出的主请求，无法修改已保存的前缀。依赖出站脱敏时，请保持两个开关关闭，避免通过 Smart 或手动回顾发送敏感文本。
- 无法复用时，Smart 预测、即时回顾和手动回顾只使用最近最多四轮问答的可见文本。指定预测模型始终走短文本路径。离开后回顾则跳过本轮。已经发出的请求失败后不会补发短文本请求。
- 命中可刷新对应前缀的 TTL，实际结果取决于服务商。长上下文的缓存读取费可能高于短文本请求，未命中时可能按完整输入收费。插件没有定时循环保活，也不修改 Pi 自带的 [`cacheWarming`](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/settings.md#model-and-thinking) 设置。

## 预测过程、费用和隐私

**smart** 保持主对话的系统提示词、用户消息、流式回复和历史记录不变。成功回复后先等 180 毫秒，再检查会话和输入框。适合预测时，插件通过 Pi 的模型接口发起一次独立请求。模型在同一次请求中判断回复类型，并参考用户的表达习惯预测具体的请求或追问。被标记为需要决策或对话结束的回复不会生成草稿。如果助手提出可以做某件事，预测任务要求转成用户发给助手的请求，并保留前提、时间和范围。没有明确下一步时，模型可以不给建议。

- 默认的短文本请求只发送独立预测指令和当前分支最近最多四轮完整问答。每轮用户消息最多取 600 个字符，助手正文最多取 1,200 个字符，过长时保留开头和结尾。不复制主系统提示词、隐藏推理、工具调用、工具结果、图片块或未提交的草稿。已经粘贴在消息里或被最终回复引用的文本仍可能包含在内。
- 检出常见密钥或密码格式时，跳过该轮和更早的内容。敏感信息检测有局限，处理敏感对话时建议关闭预测。
- 打字、粘贴、切换模型或开始新任务时，插件会取消正在进行的预测，丢弃迟到的结果。提供商仍可能对已开始的计算收费。Smart 默认请求最多 192 个输出 token，开启即时回顾后两项合计最多 512 个。重试次数设为 0，实际支持情况取决于提供商。
- 每条消息都单独标明说话人。模型参考中文或英文示例，按用户的语言起草请求。对于模型归为普通提议的草稿，插件还会检查常见的中英文推送、发布和部署用语。这个检查可能漏掉其他表达，也可能拦住无风险的请求。
- 短文本预测使用独立缓存标识和固定提示前缀，便于支持缓存的服务复用相邻预测的相同部分。未接受的建议不会写入 Pi 会话历史。

**inline 和 strong** 在主请求中加入说明，让模型随回复输出一条 JSON 注释，例如 `<!--pi-next:{"text":"怎么保留第一行？","role":"user"}-->`。插件在流式显示时隐藏识别到的标记，在 Pi 保存回复前将其移除。如果模型将建议标为助手提议，需要在同一条注释中提供用户版改写。附加内容会消耗本轮 token，也可能影响回复格式或缓存。严格输出任务可使用 smart 或关闭预测。

所有模式都由模型决定具体措辞。插件检查格式，过滤命令开头、控制字符、占位符和过长的文本，不用本地句式表改写口吻。**发送前请核对草稿**，模型仍有可能误判说话人、遗漏条件或把需要确认的操作当作普通请求。

## 安装与升级

| 操作 | 命令 |
| --- | --- |
| 仅本次试用 | `pi -e git:github.com/tzzs/pi-next-prompt` |
| 仅安装到当前项目 | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| 更新 Git 安装 | `pi update git:github.com/tzzs/pi-next-prompt` |
| 固定使用 0.6.0 | `pi install git:github.com/tzzs/pi-next-prompt@v0.6.0` |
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

安装 Python 3 和 `pexpect` 的 Unix 系统还可以运行 `npm run test:terminal`。测试使用真实 Pi 普通和全屏终端、临时会话及本地模拟服务，检查缓存断点、请求次数、取消、快捷键和保存的消息，无需真实 API 密钥。用 `TEST_AUTO_RECAP=1 npm run test:terminal` 验证离开后回顾，每种终端会实际等待三分钟。

[问题反馈](https://github.com/tzzs/pi-next-prompt/issues) · [问题标签](https://github.com/tzzs/pi-next-prompt/labels) · [Pi 扩展文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [更新记录](./CHANGELOG.md) · [MIT 许可证](./LICENSE)

GitHub 相关话题 · [pi-coding-agent](https://github.com/topics/pi-coding-agent) · [pi-extension](https://github.com/topics/pi-extension) · [prompt-suggestions](https://github.com/topics/prompt-suggestions) · [ghost-text](https://github.com/topics/ghost-text)
