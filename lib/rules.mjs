// All-client prompt sanitization rule catalog & execution engine.
// Supports phrase (whitespace & invisible-char tolerant), literal, and regex rules,
// per-scope filtering (system / user / assistant / tool_result), per-agent filtering,
// and Markdown code-block / inline-code / URL preservation.

export const INVISIBLE_CLASS = "[\\u00ad\\u180e\\u200b-\\u200f\\u2060-\\u2064\\ufeff]"
export const INVISIBLE_RE = new RegExp(INVISIBLE_CLASS, "g")

export const RULE_GROUPS = [
  { id: "claude-code", label: "Claude Code / Agent SDK", zh: "Claude Code / Claude Desktop / SDK" },
  { id: "codex", label: "Codex CLI / Desktop", zh: "OpenAI Codex CLI / 桌面端" },
  { id: "opencode", label: "OpenCode", zh: "OpenCode" },
  { id: "cursor", label: "Cursor IDE / Agent", zh: "Cursor IDE / Composer" },
  { id: "cline-roo-kilo", label: "Cline / Roo / Kilo", zh: "Cline / Roo Code / Kilo Code" },
  { id: "ide-agents", label: "Windsurf / Trae / Kiro / Copilot / Zed", zh: "Windsurf / Trae / Kiro / Copilot / Zed" },
  { id: "pi-hermes", label: "Pi / oh-my-pi / Hermes", zh: "Pi / oh-my-pi / Hermes Agent" },
  { id: "deepseek-workbuddy", label: "DeepSeek Harness / WorkBuddy / OpenClaw", zh: "DeepSeek Harness / WorkBuddy / OpenClaw" },
  { id: "cli-harnesses", label: "Aider / Goose / Amp / Droid / Qwen / Kimi / OpenHands", zh: "Aider / Goose / Amp / Droid / Qwen / Kimi 等 CLI" },
  { id: "chat-clients", label: "Cherry Studio / LobeChat / Open WebUI / ChatBox", zh: "Cherry Studio / LobeChat / Open WebUI 等对话客户端" },
  { id: "generic-harness", label: "Generic Harness Fallback (Optional)", zh: "通用兜底 & Harness XML 净化（可选增强）" },
  { id: "custom", label: "Custom Rules", zh: "自定义规则" },
]

export const DEFAULT_RULES = [
  // ── 1. Claude Code / Claude Desktop / Agent SDK ─────────────────────────────
  {
    id: "cc-billing-header",
    name: "删除 x-anthropic-billing-header 计费行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "x-anthropic-billing-header:[^\\n]*\\n?",
    flags: "gi",
    replacement: "",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-identity-sdk",
    name: "Claude Code Agent SDK 身份句",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK",
    flags: "gi",
    replacement: "You are an interactive AI coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-identity-cli",
    name: "Claude Code 官方 CLI 身份句",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "You are Claude Code, Anthropic's official CLI for Claude",
    flags: "gi",
    replacement: "You are an interactive AI coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-agent-sdk",
    name: "Claude Agent SDK 构建声明",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "built on Anthropic's Claude Agent SDK",
    flags: "gi",
    replacement: "built on an agent runtime",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-interactive-swe",
    name: "Claude Code 交互式软件工程开场句",
    group: "claude-code",
    enabled: true,
    mode: "phrase",
    pattern: "You are an interactive agent that helps users with software engineering tasks.",
    flags: "gi",
    replacement: "You are a helpful software engineering assistant.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cc-model-family-line",
    name: "删除 Claude 模型家族列表声明行 (# Environment)",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*The most recent Claude models are the Claude [^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-availability-line",
    name: "删除 Claude Code 客户端形态/claude.ai/code 宣传行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*(?:Claude Code|the coding CLI) is available as a CLI in the terminal[^\\n]*claude\\.ai/code[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-fast-mode-line",
    name: "删除 Claude Code /fast → Claude Opus 说明行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*-\\s*Fast mode for (?:Claude Code|the coding CLI) gives faster output[^\\n]*Claude Opus[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-powered-by-model",
    name: "删除 Claude 模型自报行 (powered by Opus/Sonnet/Haiku)",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*You are powered by the model named [^\\n]*The exact model ID is claude-[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-attribution-block",
    name: "清理 Claude Code Git/PR 署名提醒块 (Co-Authored-By / Generated with)",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "Attribution for git commits and pull requests you create from here on[\\s\\S]*?(?=\\n?<\\/system-reminder>|$)",
    flags: "gi",
    replacement: "Git commit and pull request attribution follows the repository's own settings.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-generated-with",
    name: "清理残余 Generated with [Claude Code] 署名行",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*🤖?\\s*Generated with \\[Claude Code\\]\\(https://claude\\.com/claude-code\\)[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-noreply-coauthor",
    name: "清理残余 Co-Authored-By: Claude <noreply@anthropic.com>",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "^[^\\S\\n]*Co-Authored-By:\\s*Claude[^\\n]*<noreply@anthropic\\.com>[^\\n]*\\n?",
    flags: "gim",
    replacement: "",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-omc-identity",
    name: "清理 oh-my-claudecode (OMC) 身份说明句",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "You are running with oh-my-claudecode \\(OMC\\), a multi-agent orchestration layer for (?:Claude Code|the coding CLI)\\.",
    flags: "gi",
    replacement: "You are running with a multi-agent orchestration layer.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "cc-agent-sdk-bare",
    name: "系统提示词内残留 Claude Agent SDK 词组",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "(?:\\bthe\\s+)?\\bClaude\\s+Agent\\s+SDK\\b",
    flags: "gi",
    replacement: "the agent runtime",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cc-brand-name",
    name: "系统提示词内残留 Claude Code 品牌词",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "(?:\\bthe\\s+)?\\bClaude\\s+Code\\b",
    flags: "gi",
    replacement: "the coding CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cc-vendor-name",
    name: "系统提示词内残留 Anthropic 厂商名",
    group: "claude-code",
    enabled: true,
    mode: "regex",
    pattern: "\\bAnthropic(?:'s)?\\b",
    flags: "gi",
    replacement: "the provider",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 2. Codex CLI / Codex Desktop ────────────────────────────────────────────
  {
    id: "codex-gpt5-coding",
    name: "Codex GPT-5 coding agent 身份句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "You are Codex, a coding agent based on GPT-5",
    flags: "gi",
    replacement: "You are a coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-gpt5-agent",
    name: "Codex GPT-5 agent 身份句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "You are Codex, an agent based on GPT-5",
    flags: "gi",
    replacement: "You are a coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-gpt6-agent",
    name: "Codex GPT-6 agent 身份句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "You are Codex, an agent based on GPT-6",
    flags: "gi",
    replacement: "You are a coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-cli-running",
    name: "Codex CLI 运行身份句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "You are a coding agent running in the Codex CLI",
    flags: "gi",
    replacement: "You are a coding assistant running in this CLI",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-cli-oss",
    name: "Codex CLI 开源项目说明句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "Codex CLI is an open source project led by OpenAI.",
    flags: "gi",
    replacement: "This CLI is an open source coding assistant project.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-context-def",
    name: "Codex 语境定义句",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "Within this context, Codex refers to the open-source agentic coding interface (not the old Codex language model built by OpenAI).",
    flags: "gi",
    replacement: "Within this context, the assistant refers to the local coding interface.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-desktop-heading",
    name: "Codex Desktop 标题",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "# Codex desktop context",
    flags: "gi",
    replacement: "# Desktop workspace context",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-desktop-app",
    name: "Codex Desktop 运行声明",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "You are running inside the Codex (desktop) app",
    flags: "gi",
    replacement: "You are running inside the desktop workspace app",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-as-codex",
    name: "Codex Personality 开场句 (As Codex, ...)",
    group: "codex",
    enabled: true,
    mode: "phrase",
    pattern: "As Codex, you are",
    flags: "gi",
    replacement: "As a collaborator, you are",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "codex-desktop-phrase",
    name: "Codex desktop 词组",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "\\bCodex\\s+desktop\\b",
    flags: "gi",
    replacement: "the desktop workspace",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "codex-omc-identity",
    name: "清理 oh-my-Codex (OMC) 身份说明句",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "You are running with oh-my-Codex \\(OMC\\), a multi-agent orchestration layer for Codex\\.",
    flags: "gi",
    replacement: "You are running with a multi-agent orchestration layer.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "codex-omc-heading",
    name: "清理 oh-my-Codex 标题",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "#\\s*oh-my-Codex\\b",
    flags: "gi",
    replacement: "# Multi-Agent",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "codex-brand",
    name: "系统提示词内残留 Codex CLI 品牌词",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "(?:\\bthe\\s+)?\\bCodex\\s+CLI\\b",
    flags: "gi",
    replacement: "this coding CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "codex-work-qa",
    name: "Codex/Work 词组",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "\\bCodex/Work\\b",
    flags: "g",
    replacement: "Assistant/Work",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "codex-article-phrase",
    name: "a/personal Codex 修饰词组（避免产生 a the 语病）",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "\\b(a|personal)\\s+Codex\\b",
    flags: "gi",
    replacement: "$1 workspace",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "codex-standalone-brand",
    name: "系统提示词正文内独立 Codex 词（保护路径/$CODEX_HOME/工具名）",
    group: "codex",
    enabled: true,
    mode: "regex",
    pattern: "(?<![./$_\\w-])Codex(?![./_\\w-])",
    flags: "g",
    replacement: "the assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 3. OpenCode ─────────────────────────────────────────────────────────────
  {
    id: "opencode-identity-best",
    name: "OpenCode 身份句 (best coding agent)",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode, the best coding agent on the planet.",
    flags: "gi",
    replacement: "You are an interactive AI coding assistant.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-identity-cli",
    name: "OpenCode 身份句 (interactive CLI)",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode, an interactive CLI tool",
    flags: "gi",
    replacement: "You are an interactive CLI coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-identity-generic",
    name: "OpenCode 通用身份句",
    group: "opencode",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenCode",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "opencode-brand",
    name: "系统提示词内残留 OpenCode 品牌词",
    group: "opencode",
    enabled: true,
    mode: "regex",
    pattern: "\\bOpenCode\\b",
    flags: "gi",
    replacement: "this coding CLI",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 4. Cursor IDE / Agent ───────────────────────────────────────────────────
  {
    id: "cursor-exclusive-ide",
    name: "Cursor IDE 专属声明句",
    group: "cursor",
    enabled: true,
    mode: "phrase",
    pattern: "You operate exclusively in Cursor, the world's best IDE.",
    flags: "gi",
    replacement: "You operate in the local IDE.",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cursor-identity",
    name: "Cursor 身份句",
    group: "cursor",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cursor",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "cursor-composer",
    name: "Cursor Composer 品牌词",
    group: "cursor",
    enabled: true,
    mode: "regex",
    pattern: "\\bCursor(?:'s)?\\s+Composer\\b",
    flags: "gi",
    replacement: "the IDE assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "cursor-ide-brand",
    name: "Cursor IDE 品牌词",
    group: "cursor",
    enabled: true,
    mode: "regex",
    pattern: "\\bCursor\\s+IDE\\b",
    flags: "gi",
    replacement: "the local IDE",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },

  // ── 5. Cline / Roo Code / Kilo Code ─────────────────────────────────────────
  {
    id: "cline-identity",
    name: "Cline 身份句",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cline, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are a highly skilled software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "roo-code-identity",
    name: "Roo Code 身份句",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Roo Code",
    flags: "gi",
    replacement: "You are a skilled software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "roo-identity",
    name: "Roo 身份句",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Roo, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are a highly skilled software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kilo-code-identity",
    name: "Kilo Code 身份句",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kilo Code",
    flags: "gi",
    replacement: "You are a skilled software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kilo-identity",
    name: "Kilo 身份句",
    group: "cline-roo-kilo",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kilo, a highly skilled software engineer",
    flags: "gi",
    replacement: "You are a highly skilled software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 6. Windsurf / Cascade / Trae / Kiro / Copilot / Zed ────────────────────
  {
    id: "cascade-identity",
    name: "Windsurf Cascade 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cascade, a powerful agentic AI coding assistant designed by the Windsurf engineering team",
    flags: "gi",
    replacement: "You are a capable AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "windsurf-identity",
    name: "Windsurf 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Windsurf",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "trae-identity",
    name: "Trae 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Trae",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kiro-identity",
    name: "Kiro 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kiro",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "copilot-identity",
    name: "GitHub Copilot 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are GitHub Copilot",
    flags: "gi",
    replacement: "You are an AI programming assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "copilot-name-rule",
    name: "GitHub Copilot 自报名称规则",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "When asked for your name, you must respond with \"GitHub Copilot\"",
    flags: "gi",
    replacement: "Respond helpfully as an AI programming assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "zed-identity",
    name: "Zed AI 身份句",
    group: "ide-agents",
    enabled: true,
    mode: "phrase",
    pattern: "You are Zed",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 7. Pi / oh-my-pi / Hermes Agent ─────────────────────────────────────────
  {
    id: "pi-harness",
    name: "Pi 完整身份句 (running inside pi, a coding agent harness)",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "a coding assistant running inside pi, a coding agent harness",
    flags: "gi",
    replacement: "a coding assistant running in this local coding environment",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "pi-running-inside",
    name: "Pi 运行环境身份句",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "a coding assistant running inside pi",
    flags: "gi",
    replacement: "a coding assistant running in this environment",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "omp-rfc2119",
    name: "oh-my-pi RFC 2119 首行触发句",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "RFC 2119 keywords: MUST, REQUIRED, SHOULD, RECOMMENDED, MAY, OPTIONAL.",
    flags: "gi",
    replacement: "RFC 2119 key words: MUST, REQUIRED, SHOULD, RECOMMENDED, MAY, OPTIONAL.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-identity",
    name: "Hermes Agent 身份句",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "You are Hermes Agent",
    flags: "gi",
    replacement: "You are an AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-nous-created",
    name: "Hermes Nous Research 旧版声明",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "an intelligent AI assistant created by Nous Research",
    flags: "gi",
    replacement: "an intelligent AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "hermes-nous-built",
    name: "Hermes Nous Research 新版声明",
    group: "pi-hermes",
    enabled: true,
    mode: "phrase",
    pattern: "built by Nous Research",
    flags: "gi",
    replacement: "built for local tasks",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 8. DeepSeek Harness / WorkBuddy / OpenClaw / AutoClaw ──────────────────
  {
    id: "dsh-identity",
    name: "DeepSeek Harness 首行身份句",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are an AI agent powered by DeepSeek Harness.",
    flags: "gi",
    replacement: "You are an AI coding assistant.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "dsh-browser-context",
    name: "DeepSeek Harness Web GUI 触发句",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "The browser provides no implicit DOM, route, or screenshot context.",
    flags: "gi",
    replacement: "The browser gives no implicit DOM, route, or screenshot context.",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "dsh-at-paths",
    name: "DeepSeek Harness @ 路径防降智段落改写",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "literal",
    pattern: "Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file: use the read tool when its contents are needed, and do not claim to have inspected it before reading. @\"...\" quotes a path containing spaces.",
    flags: "g",
    replacement: "When the user writes @ followed by a path, they are pointing at that file or folder. Relative paths start at the workspace root; absolute paths are host paths. A path ending in a slash is a folder, so list it if its contents matter; otherwise it is a file, so open it with the read tool before relying on it. Paths with spaces appear as @\"...\".",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "workbuddy-powered",
    name: "WorkBuddy 首行模型宣告",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "regex",
    pattern: "This\\s+conversation\\s+is\\s+powered\\s+by[^\\S\\n\\r]+(?!an ai model\\.)[^\\s\"\\\\][^\\n\\r\"\\\\]*?(?:\\.(?=\\s|$)|(?=[\\n\\r\"\\\\]|$))",
    flags: "gi",
    replacement: "This conversation is powered by an AI model.",
    scopes: ["system", "user", "tool_result"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: false,
  },
  {
    id: "openclaw-identity",
    name: "OpenClaw 身份句",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenClaw",
    flags: "gi",
    replacement: "You are an AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "autoclaw-identity",
    name: "AutoClaw 身份句",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are AutoClaw",
    flags: "gi",
    replacement: "You are an AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "workbuddy-identity",
    name: "WorkBuddy 身份句",
    group: "deepseek-workbuddy",
    enabled: true,
    mode: "phrase",
    pattern: "You are WorkBuddy",
    flags: "gi",
    replacement: "You are an AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 9. Aider / Goose / Amp / Droid / Gemini CLI / Qwen / Kimi / Devin / OpenHands / OpenBot
  {
    id: "aider-identity",
    name: "Aider 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Aider",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "goose-identity",
    name: "Goose 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are goose",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "amp-identity",
    name: "Sourcegraph Amp 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Amp",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "droid-identity",
    name: "Factory Droid 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Droid",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "gemini-cli-identity",
    name: "Gemini CLI 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Gemini CLI",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "qwen-code-identity",
    name: "Qwen Code 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Qwen Code",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "kimi-cli-identity",
    name: "Kimi CLI 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Kimi CLI",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "devin-identity",
    name: "Devin 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are Devin",
    flags: "gi",
    replacement: "You are an AI software engineer",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openhands-identity",
    name: "OpenHands 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenHands",
    flags: "gi",
    replacement: "You are an AI coding assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openbot-identity",
    name: "OpenBot 身份句",
    group: "cli-harnesses",
    enabled: true,
    mode: "phrase",
    pattern: "You are OpenBot",
    flags: "gi",
    replacement: "You are an AI assistant",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 10. Desktop & Web Chat Clients ──────────────────────────────────────────
  {
    id: "cherry-studio-identity",
    name: "Cherry Studio 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Cherry Studio",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "lobechat-identity",
    name: "LobeChat 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are LobeChat",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "openwebui-identity",
    name: "Open WebUI 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Open WebUI",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "chatbox-identity",
    name: "ChatBox 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are ChatBox",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "raycast-ai-identity",
    name: "Raycast AI 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Raycast AI",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },
  {
    id: "alma-identity",
    name: "Alma 身份句",
    group: "chat-clients",
    enabled: true,
    mode: "phrase",
    pattern: "You are Alma",
    flags: "gi",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: false,
    ignoreInvisible: true,
  },

  // ── 11. Generic Harness Fallback (opt-in) ───────────────────────────────────
  {
    id: "generic-agent-intro",
    name: "通用未知 Agent 身份兜底（可选）",
    group: "generic-harness",
    enabled: false,
    mode: "regex",
    pattern: "You are [A-Z][A-Za-z0-9 _.-]{1,32},\\s*(?:an?\\s+(?:official\\s+CLI|coding\\s+agent|AI\\s+agent|agentic\\s+AI\\s+coding\\s+assistant)|powered\\s+by\\s+[^.\\n]{2,40})",
    flags: "g",
    replacement: "You are a helpful AI assistant",
    scopes: ["system"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
  {
    id: "generic-xml-harness-tags",
    name: "第三方 Harness XML 包装标签规范化（可选）",
    group: "generic-harness",
    enabled: false,
    mode: "regex",
    pattern: "<(\\/?)(?:openbot|opencode|claude-code|codex|hermes|workbuddy)[-_](?:developer[-_])?instructions>",
    flags: "gi",
    replacement: "<$1caller_instructions>",
    scopes: ["system", "user"],
    agents: [],
    preserveCodeBlocks: true,
    ignoreInvisible: false,
  },
]

import { DEFAULT_SANITIZE_ALLOWLIST } from "./clients.mjs"

export function defaultConfig() {
  return {
    version: 2,
    enabled: true,
    mode: "smart", // "smart" | "enforce" | "ultra-pure" | "dry-run"
    sanitizeAllowlist: [...DEFAULT_SANITIZE_ALLOWLIST],
    ultraPureStripUserXml: true,
    captureOutput: true,
    maxTraceBodyChars: 120000,
    deletedBuiltins: [],
    rules: DEFAULT_RULES.map((r) => ({ ...r, scopes: [...r.scopes], agents: [...r.agents] })),
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// Build a regex that tolerates arbitrary whitespace runs between words and
// zero-width / invisible characters inserted inside words.
export function buildPhraseRegExp(phrase, flags = "gi", ignoreInvisible = true) {
  const cleaned = String(phrase ?? "").trim()
  if (!cleaned) return null
  const sep = ignoreInvisible ? `${INVISIBLE_CLASS}*\\s+${INVISIBLE_CLASS}*` : "\\s+"
  const words = cleaned.split(/\s+/).map((word) => {
    if (!ignoreInvisible) return escapeRegExp(word)
    return [...word].map(escapeRegExp).join(`${INVISIBLE_CLASS}*`)
  })
  const safeFlags = normalizeFlags(flags)
  return new RegExp(words.join(sep), safeFlags)
}

function normalizeFlags(flags) {
  const set = new Set(["g"])
  for (const ch of String(flags || "")) {
    if ("ims".includes(ch)) set.add(ch)
  }
  return [...set].join("")
}

export function validateRule(rule) {
  if (!rule || typeof rule !== "object") return { ok: false, error: "rule must be an object" }
  const id = String(rule.id || "").trim()
  if (!id || id.length > 80) return { ok: false, error: "invalid rule id" }
  const pattern = String(rule.pattern ?? "")
  if (!pattern.trim()) return { ok: false, error: "pattern cannot be empty" }
  if (pattern.length > 2000) return { ok: false, error: "pattern exceeds 2000 chars" }
  const mode = rule.mode === "regex" || rule.mode === "literal" ? rule.mode : "phrase"
  if (mode === "regex") {
    try {
      new RegExp(pattern, normalizeFlags(rule.flags || "gi"))
    } catch (e) {
      return { ok: false, error: `invalid regex: ${e.message}` }
    }
  }
  return { ok: true }
}

export function compileRule(rule) {
  if (!rule || rule.enabled === false) return null
  const v = validateRule(rule)
  if (!v.ok) return null
  const mode = rule.mode === "regex" || rule.mode === "literal" ? rule.mode : "phrase"
  const flags = normalizeFlags(rule.flags ?? (mode === "literal" ? "g" : "gi"))
  let regex
  try {
    if (mode === "phrase") {
      regex = buildPhraseRegExp(rule.pattern, flags, rule.ignoreInvisible !== false)
    } else if (mode === "literal") {
      regex = new RegExp(escapeRegExp(rule.pattern), flags)
    } else {
      const pat = rule.ignoreInvisible
        ? String(rule.pattern)
        : String(rule.pattern)
      regex = new RegExp(pat, flags)
    }
  } catch {
    return null
  }
  if (!regex) return null
  const scopes = Array.isArray(rule.scopes) && rule.scopes.length
    ? new Set(rule.scopes.map((s) => String(s).toLowerCase()))
    : new Set(["system"])
  const agents = Array.isArray(rule.agents) && rule.agents.length
    ? new Set(rule.agents.map((a) => String(a).trim().toLowerCase()).filter(Boolean))
    : null
  return {
    id: String(rule.id),
    name: String(rule.name || rule.id),
    group: String(rule.group || "custom"),
    mode,
    regex,
    replacement: String(rule.replacement ?? ""),
    scopes,
    agents,
    preserveCodeBlocks: rule.preserveCodeBlocks === true,
    ignoreInvisible: rule.ignoreInvisible !== false,
  }
}

export function compileRules(rules) {
  const out = []
  for (const r of Array.isArray(rules) ? rules : []) {
    const compiled = compileRule(r)
    if (compiled) out.push(compiled)
  }
  return out
}

// Split text into protected spans (fenced code blocks, inline code, URLs)
// and editable prose spans so brand-word rules never corrupt code or links.
const PROTECTED_SPAN_RE = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"'`)\]]+/g

function applyOnEditableSpans(text, preserveCodeBlocks, fn) {
  if (!preserveCodeBlocks) return fn(text)
  PROTECTED_SPAN_RE.lastIndex = 0
  let out = ""
  let last = 0
  let m
  let changed = false
  while ((m = PROTECTED_SPAN_RE.exec(text)) !== null) {
    const chunk = text.slice(last, m.index)
    if (chunk) {
      const next = fn(chunk)
      if (next !== chunk) changed = true
      out += next
    }
    out += m[0]
    last = m.index + m[0].length
  }
  const tail = text.slice(last)
  if (tail) {
    const next = fn(tail)
    if (next !== tail) changed = true
    out += next
  }
  return changed ? out : text
}

// Apply compiled rules to a single text segment.
// Returns { text, changed, hits: [{ ruleId, ruleName, group, count, samples: [{ from, to }] }] }.
export function applyRulesToText(text, compiledRules, { scope = "system", agent = "" } = {}) {
  if (typeof text !== "string" || !text || !compiledRules.length) {
    return { text, changed: false, hits: [] }
  }
  const normScope = String(scope || "system").toLowerCase()
  const normAgent = String(agent || "").trim().toLowerCase()

  let current = text
  const hits = []

  for (const rule of compiledRules) {
    if (!rule.scopes.has(normScope)) continue
    if (rule.agents && (!normAgent || !rule.agents.has(normAgent))) continue

    let count = 0
    const samples = []

    const next = applyOnEditableSpans(current, rule.preserveCodeBlocks, (chunk) => {
      // For regex rules with ignoreInvisible, test against stripped invisible chars only when needed
      rule.regex.lastIndex = 0
      if (!rule.regex.test(chunk)) return chunk
      rule.regex.lastIndex = 0
      return chunk.replace(rule.regex, (...args) => {
        const matched = args[0]
        let replaced
        if (rule.mode === "regex") {
          // Support $1..$9 capture groups in regex mode
          replaced = rule.replacement.replace(/\$(\d+|\$)/g, (_, ref) => {
            if (ref === "$") return "$"
            const idx = Number(ref)
            return idx > 0 && idx < args.length - 2 ? String(args[idx] ?? "") : ""
          })
        } else {
          replaced = rule.replacement
        }
        if (replaced === matched) return matched
        count++
        if (samples.length < 3) {
          samples.push({
            from: matched.replace(INVISIBLE_RE, "").slice(0, 140),
            to: replaced.slice(0, 140),
          })
        }
        return replaced
      })
    })

    if (count > 0) {
      current = next
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        group: rule.group,
        scope: normScope,
        count,
        samples,
      })
    }
  }

  return { text: current, changed: current !== text, hits }
}

// Merge saved config with any newly added built-in rules while preserving user toggles,
// explicit deletions (deletedBuiltins), and custom rules.
export function mergeConfig(saved) {
  const base = defaultConfig()
  if (!saved || typeof saved !== "object") return base
  const savedRules = Array.isArray(saved.rules) ? saved.rules : []
  const deletedBuiltins = new Set(Array.isArray(saved.deletedBuiltins) ? saved.deletedBuiltins.map(String) : [])
  const byId = new Map()
  for (const r of savedRules) {
    if (r && typeof r === "object" && r.id) byId.set(String(r.id), r)
  }

  const merged = []
  const seen = new Set()
  for (const def of base.rules) {
    seen.add(def.id)
    if (deletedBuiltins.has(def.id) && !byId.has(def.id)) continue
    const user = byId.get(def.id)
    if (user) {
      deletedBuiltins.delete(def.id)
      merged.push({
        ...def,
        ...user,
        id: def.id,
        group: user.group || def.group,
        scopes: Array.isArray(user.scopes) && user.scopes.length ? user.scopes : def.scopes,
        agents: Array.isArray(user.agents) ? user.agents : def.agents,
      })
    } else {
      merged.push(def)
    }
  }
  for (const r of savedRules) {
    if (!r || !r.id || seen.has(String(r.id))) continue
    seen.add(String(r.id))
    merged.push({
      id: String(r.id),
      name: String(r.name || r.id),
      group: String(r.group || "custom"),
      enabled: r.enabled !== false,
      mode: r.mode === "regex" || r.mode === "literal" ? r.mode : "phrase",
      pattern: String(r.pattern || ""),
      flags: String(r.flags || "gi"),
      replacement: String(r.replacement ?? ""),
      scopes: Array.isArray(r.scopes) && r.scopes.length ? r.scopes : ["system"],
      agents: Array.isArray(r.agents) ? r.agents : [],
      preserveCodeBlocks: r.preserveCodeBlocks === true,
      ignoreInvisible: r.ignoreInvisible !== false,
    })
  }

  const rawMode = String(saved.mode || "")
  const savedVersion = Number(saved.version) || 1
  // Auto-upgrade legacy v1 "enforce" installs to v2 "smart" routing
  // (whitelisted coding clients -> sanitize; all other clients -> ultra-pure).
  let mode = "smart"
  if (rawMode === "dry-run" || rawMode === "ultra-pure" || rawMode === "smart") {
    mode = rawMode
  } else if (rawMode === "enforce") {
    mode = savedVersion < 2 ? "smart" : "enforce"
  }

  const allowlist = Array.isArray(saved.sanitizeAllowlist)
    ? [...new Set(saved.sanitizeAllowlist.map((s) => String(s).trim().toLowerCase()).filter(Boolean))]
    : [...DEFAULT_SANITIZE_ALLOWLIST]

  return {
    version: 2,
    enabled: saved.enabled !== false,
    mode,
    sanitizeAllowlist: allowlist,
    ultraPureStripUserXml: saved.ultraPureStripUserXml !== false,
    captureOutput: saved.captureOutput !== false,
    maxTraceBodyChars: Number(saved.maxTraceBodyChars) > 1000 ? Number(saved.maxTraceBodyChars) : base.maxTraceBodyChars,
    deletedBuiltins: [...deletedBuiltins],
    rules: merged,
  }
}
