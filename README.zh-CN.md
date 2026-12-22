# Pi Next Prompt · 下一句预测

[English](./README.md) · **简体中文**

Pi 的当前模型在生成回复时顺便预测用户的下一句话。插件从回复末尾取出建议，等整轮任务结束后在空输入框中显示灰字。**插件不会为预测额外调用模型**，也不会在打字时请求补全。

```sh
pi install git:github.com/tzzs/pi-next-prompt
```

![Pi 建议追问如何保留 CSV 首行，按 Tab 采纳并补充要求，发送后按 Esc 忽略下一条建议](./assets/demo.gif)

*在 Pi 终端中实录，模型回复由本地脚本模拟。底部高亮按键展示了采纳、发送和取消操作。*

## 使用方法

运行上面的安装命令，启动 Pi 或在已有会话中执行 `/reload`。提问后让输入框保持空白。如果模型给出了追问建议，整轮任务结束时就会显示灰字。

| 操作 | 效果 |
| --- | --- |
| Tab | 把建议填入草稿，可继续编辑 |
| Esc 或直接打字 | 舍弃当前建议 |
| Enter | 只提交已经填入的内容，灰字不会自动发送 |
| `/predict` | 查看开关和最近一次预测的状态 |
| `/predict test` | 在空输入框里显示本地预览，不请求模型 |
| `/predict strong` | 开启增强模式，从下一次提问起额外提醒模型输出建议 |
| `/predict on`、`/predict off` | 恢复普通模式或关闭本次会话的预测，重新加载后回到普通模式 |

## 试用、安装与升级

已在 `@earendil-works/pi-coding-agent` 1.11.0 的普通和全屏模式下测试。需要 Pi 已配置对话模型。单文件插件使用 Pi 提供的模块，无需另装依赖。

如果之前把单文件放进了 `~/.pi/agent/extensions/` 或项目的 `.pi/extensions/`，请将旧文件移到扩展目录之外，避免重复加载。新版使用当前模型，不再读取旧配置 `PI_PREDICT_MODEL`。

| 操作 | 命令 |
| --- | --- |
| 仅本次试用 | `pi -e git:github.com/tzzs/pi-next-prompt` |
| 仅安装到当前项目 | `pi install -l git:github.com/tzzs/pi-next-prompt` |
| 更新 | `pi update git:github.com/tzzs/pi-next-prompt` |
| 卸载 | `pi remove git:github.com/tzzs/pi-next-prompt` |

### 单文件或本地目录

下载 [pi-next-prompt.ts](./pi-next-prompt.ts)，在文件所在目录运行 `pi -e ./pi-next-prompt.ts` 即可试用一次。要长期启用，把文件放入 `~/.pi/agent/extensions/`，然后执行 `/reload`。已下载整个仓库时，也可以在其上级目录执行 `pi install ./pi-next-prompt`，Pi 会直接引用该目录。

## 工作原理和费用

1. 在 `before_agent_start` 中，插件向系统提示加入一段固定说明。这段说明要求模型在每次普通对话回复的末尾另起一行附加建议。
2. Pi 流式渲染时，插件通过 `registerMarkdownTransformer` 隐藏正在输出的标记。收到 `message_end` 后，插件将识别出的标记移出助手正文，再交给 Pi 显示和保存。工具调用、用量信息及其他文本块保持原样。
3. `agent_settled` 触发后，只有最后一条成功回复中的有效建议才有机会显示。输入框必须为空且获得焦点，不能有排队消息或补全菜单。插件不发送或执行建议。

```text
解析函数已经写好，还没添加测试。
<!--pi-next:给解析函数补上单元测试，覆盖空字符串。-->
```

**增强模式可选。** 如果模型经常省略建议，可以在提问前执行 `/predict strong`。插件在发给模型的最新用户消息副本末尾附加格式提醒，Pi 保存的用户原文不变。提醒可能影响回答内容和提示缓存。用 `/predict on` 可恢复只添加系统提示的普通模式。

新增开销是系统提示、可选提醒和建议占用的 token。Pi 自身的工具调用、重试或后续任务仍可能触发多次请求。模型不提供建议时，插件会留空，绝不补发请求。

预测使用这次对话已有的上下文。插件不会把草稿或聊天记录另行发往其他模型。模型提供商和读取原始流的其他扩展仍能看到原始输出。插件会过滤部分敏感信息、控制字符、命令开头和超过 80 字符的建议，发送前仍请核对内容。

## 限制与排查

- 看不到灰字时，先执行 `/predict test`。如果出现本地预览和 `[Tab]`，按 Esc 取消，正常提问一次，等回复完成后用 `/predict` 查看原因。若提示命令用法里没有 `test`，请更新插件后执行 `/reload`。
- “未收到预测标记”表示插件没找到可识别的标记。可以用 `/predict strong` 再提一个问题。即使开启增强模式，模型也可能省略预测。“建议被过滤”表示内容是占位符、过长或未通过安全检查。
- 插件也能识别紧跟在句末标点之后或单独放在首行的标记。其他格式的标记可能留在正文里。对严格的 JSON、代码或逐字输出任务，建议先用 `/predict off`。
- 输入框已有草稿、窗口过窄、任务中止、模型回答截断时，插件不会展示建议。执行 `/predict` 可查看状态。
- 仅支持交互式终端。已有其他插件接管编辑器时，本插件会跳过安装。后加载的自定义编辑器也可能覆盖本插件。旧版 Pi 可能缺少相关接口。

## 开发与验证

在项目根目录使用 Node.js 24 执行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm test
```

在安装了 Python 3 和 `pexpect` 的 Unix 系统上，还可以运行 `npm run test:terminal`。测试在临时目录中使用真实 Pi 终端和本地模拟模型，检查每种模式下 5 条普通消息对应 5 次请求，检查流式显示、Tab、开关、保存的助手正文和下一轮请求。真实模型给出建议的频率和质量取决于模型及对话内容。

[Pi 扩展文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [更新记录](./CHANGELOG.md) · [MIT 许可证](./LICENSE)
