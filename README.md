# Magpie Prompt Guard（提示词边界与实时监控控制台）

一个零依赖的 [Magpie](https://usemagpie.ai) 原生插件：在请求离开 Magpie 网关前对**全部主流知名客户端**的提示词做可控清洗，并在 Magpie 侧边栏直接提供一个**实时输入/输出 Diff 监控控制台**。

## 核心能力

- **智能分流模式（`smart`，默认开启）**：
  - **四大编程客户端白名单**（`Claude Code`、`Codex`、`Antigravity (agy)`、`Gemini CLI` — 支持 Header 与正文/工具双层指纹识别，经代理 `Go-http-client` 转发同样准确命中）：保留完整系统指令与工具链，走精细规则清洗。
  - **其他所有客户端**（Kelivo、Cherry Studio、ChatBox、Open WebUI、未知套壳/记忆插件等）：自动开启**超纯净模式（Ultra-Pure）**——剥离全部外部 `system` / `developer` / `systemInstruction` / `instructions` 及用户轮次注入的记忆 XML 块，只保留人类与模型的真实多轮对话交给原生 `agy` 打包，彻底规避第三方客户端固定模板触发上游拒绝。
- **12 组全客户端内置规则**（按组一键开关、逐条可编辑、热生效）：
  - `claude-code`：Claude Code / Claude Desktop / Claude Agent SDK（删 `x-anthropic-billing-header`、身份句与残留品牌词）
  - `codex`：OpenAI Codex CLI / Codex Desktop（GPT-5 / GPT-6 / `AGENTS.md` / Desktop 语境）
  - `opencode`：OpenCode 全变体与品牌词
  - `cursor`：Cursor IDE / Composer
  - `cline-roo-kilo`：Cline / Roo Code / Kilo Code
  - `ide-agents`：Windsurf (Cascade) / Trae / Kiro / GitHub Copilot / Zed
  - `pi-hermes`：Pi / oh-my-pi (RFC 2119) / Hermes Agent (Nous Research)
  - `deepseek-workbuddy`：DeepSeek Harness（含 `@` 路径防降智改写）/ WorkBuddy / OpenClaw / AutoClaw
  - `cli-harnesses`：Aider / Goose / Amp / Droid / Gemini CLI / Qwen Code / Kimi CLI / Devin / OpenHands / OpenBot
  - `chat-clients`：Cherry Studio / LobeChat / Open WebUI / ChatBox / Raycast AI / Alma
  - `generic-harness`：通用未知 Agent 身份兜底 + Harness XML 包装标签规范化（默认关闭，可一键启用）
  - `custom`：网页端随时新增自定义关键词 / 正则规则（支持代码块与 URL 保护、无视零宽字符绕过）
- **多协议支持**：完整兼容 Anthropic Messages (`/v1/messages`)、OpenAI Chat (`/v1/chat/completions`)、OpenAI Responses (`/v1/responses`) 与 Gemini 协议，严格保护 `model`、`stream`、`tools`、`tool_choice` 及图片块不变，不触发 Magpie 钩子回滚。
- **可选工具描述清洗（`middleware.js`）**：按需清洗 `tools[].description` 里的品牌词，绝不改动工具名（`name`）与 JSON Schema 参数定义。
- **实时输入 / 输出监控控制台（`page.service`）**：
  - 直接嵌入 Magpie 侧边栏，经由 `magpie web` 现有 HTTPS 域名与 `MAGPIE_WEB_KEY` 反代保护，无需额外部署容器或开放端口。
  - SSE 实时推送每条请求的「入站原文 vs 出站改写」并排/统一高亮 Diff、命中规则明细、模型完整输出（Thinking / Text / Tool Calls）、Token 与耗时统计。
  - 支持 **执行清洗 (`enforce`) / 仅监控 (`dry-run`) / 暂停 (`off`)** 一键切换，自带 **在线试扫沙盒**。

## 在 Magpie 中安装

在 Magpie WebUI 的 **插件 → 已有想装的？** 输入框填入：

```text
github:hongyuqi1900-g/magpie-prompt-guard
```

或命令行安装：

```bash
magpie plugin add github:hongyuqi1900-g/magpie-prompt-guard
```

安装并启用后，刷新 Magpie 侧边栏即可看到 **「提示词边界」** 页面。

## 可选插件选项

在 Magpie **插件 → 已安装 → Prompt Guard → 选项** 中可调整：

```json
{
  "port": 3498,
  "gatewayTimeoutMs": 2000,
  "scrubToolDescriptions": false,
  "toolTargetProviders": ["agy-cli"],
  "extraToolReplace": {}
}
```

- `scrubToolDescriptions`: 设为 `true` 时，在 `onProvider` 阶段同步清洗目标供应商请求中 `tools[].description` 的品牌词（不影响工具名和参数结构）。
- `toolTargetProviders`: 工具描述清洗生效的供应商 ID 或账号种类列表（默认 `["agy-cli"]`，填 `["*"]` 表示全部）。
- `extraToolReplace`: 附加给工具描述清洗的自定义词典，例如 `{ "MyInternalTool": "the workspace tool" }`。
- `port` 被占用时（例如 Magpie 更换插件宿主进程的瞬间由旧宿主短暂占住 3498），Prompt Guard 会先快速重试、随后降速后台持续重试，端口一释放就自动接管，不再因 `EADDRINUSE` 直接放弃；`deactivate` / `dispose` 会主动交还端口。

## 数据持久化

规则配置与滚动追踪日志保存在 `$XDG_CONFIG_HOME/magpie/prompt-guard/`（Docker 容器中即 `/config/magpie/prompt-guard/`）：
- `rules.json`：全局模式开关与所有规则
- `traces.jsonl` / `traces.jsonl.1`：滚动追踪日志（单文件上限 8 MiB，自动轮转）

## 本地开发与测试

```bash
node --test test/*.test.mjs
# 本地独立预览控制台
node service.mjs
```

## License

MIT
