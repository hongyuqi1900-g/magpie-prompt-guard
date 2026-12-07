// Two-layer client family classifier for Smart Routing:
// 1. Checks Magpie ctx.caller.agent / ctx.agent headers first.
// 2. Falls back to prompt & declared-tool fingerprints so proxied clients
//    (e.g. Codex or Antigravity arriving with User-Agent: Go-http-client)
//    are still accurately recognized as whitelisted coding clients.

export const ALLOWLIST_CLIENTS = [
  { id: "claude-code", label: "Claude Code", zh: "Claude Code / Agent SDK" },
  { id: "codex", label: "Codex", zh: "OpenAI Codex CLI / 桌面端" },
  { id: "antigravity", label: "Antigravity (agy)", zh: "Antigravity (agy)" },
  { id: "gemini-cli", label: "Gemini CLI", zh: "Gemini CLI" },
]

export const DEFAULT_SANITIZE_ALLOWLIST = ["claude-code", "codex", "antigravity", "gemini-cli"]

function normalizeAgentHeader(raw) {
  const s = String(raw || "").trim().toLowerCase()
  if (!s || s === "unknown") return ""
  if (s === "claude" || s === "claude-code" || s.includes("claude-code") || s.includes("claude_code")) return "claude-code"
  if (s === "codex" || s.includes("codex")) return "codex"
  if (s === "antigravity" || s === "agy" || s.includes("antigravity")) return "antigravity"
  if (s === "gemini-cli" || s === "gemini_cli" || s.includes("gemini-cli")) return "gemini-cli"
  return ""
}

function collectSystemPreview(body) {
  if (!body || typeof body !== "object") return ""
  const chunks = []
  const push = (v) => {
    if (typeof v === "string" && v) chunks.push(v.slice(0, 6000))
  }
  if (typeof body.system === "string") push(body.system)
  else if (Array.isArray(body.system)) {
    for (const b of body.system) if (b?.type === "text") push(b.text)
  }
  if (typeof body.instructions === "string") push(body.instructions)
  const gemSys = body.systemInstruction || body.system_instruction
  if (gemSys && Array.isArray(gemSys.parts)) {
    for (const p of gemSys.parts) push(p?.text)
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages.slice(0, 6)) {
      if (m?.role === "system" || m?.role === "developer") {
        if (typeof m.content === "string") push(m.content)
        else if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === "text") push(b.text)
      }
    }
  }
  if (Array.isArray(body.input)) {
    for (const item of body.input.slice(0, 6)) {
      if (item?.role === "system" || item?.role === "developer") {
        if (typeof item.content === "string") push(item.content)
        else if (Array.isArray(item.content)) for (const b of item.content) push(b?.text)
      }
    }
  }
  return chunks.join("\n")
}

function collectFirstUserPreview(body) {
  if (!body || typeof body !== "object") return ""
  const chunks = []
  const push = (v) => { if (typeof v === "string" && v) chunks.push(v.slice(0, 2000)) }
  if (Array.isArray(body.contents)) {
    for (const c of body.contents.slice(0, 2)) {
      if (c?.role !== "model" && Array.isArray(c?.parts)) {
        for (const p of c.parts) push(p?.text)
      }
    }
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages.slice(0, 2)) {
      if (m?.role === "user") {
        if (typeof m.content === "string") push(m.content)
        else if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === "text") push(b.text)
      }
    }
  }
  return chunks.join("\n")
}

export function detectClientFamily(body, { agent = "", caller = null, toolNames = [] } = {}) {
  // Layer 1: explicit header / caller identity from Magpie
  const fromCaller = normalizeAgentHeader(caller?.agent)
  if (fromCaller) return { family: fromCaller, source: "caller" }
  const fromAgent = normalizeAgentHeader(agent)
  if (fromAgent) return { family: fromAgent, source: "header" }

  // Layer 2: system prompt & tool fingerprints (handles Go-http-client / proxy relays)
  const sys = collectSystemPreview(body)
  const usr = collectFirstUserPreview(body)
  const tools = new Set(Array.isArray(toolNames) ? toolNames : [])

  // 2a. Antigravity (agy)
  if (
    /<identity>\s*You are Antigravity\b/i.test(sys) ||
    (tools.has("invoke_subagent") && (tools.has("update_steps") || tools.has("manage_subagents"))) ||
    (/You are a conversation title generator\./i.test(sys) && /<USER_REQUEST>/i.test(usr)) ||
    (/<USER_REQUEST>[\s\S]*<\/USER_REQUEST>/.test(usr) && /<ADDITIONAL_METADATA>/i.test(usr))
  ) {
    return { family: "antigravity", source: "fingerprint" }
  }

  // 2b. Claude Code / Agent SDK
  if (
    /x-anthropic-billing-header:/i.test(sys) ||
    /You are Claude Code\b/i.test(sys) ||
    /Anthropic's official CLI for Claude/i.test(sys) ||
    /Claude Agent SDK/i.test(sys) ||
    (tools.has("Bash") && tools.has("Edit") && tools.has("Read") && (tools.has("Glob") || tools.has("Grep")))
  ) {
    return { family: "claude-code", source: "fingerprint" }
  }

  // 2c. OpenAI Codex CLI / Desktop
  if (
    /\bYou are Codex\b/i.test(sys) ||
    /running in the Codex CLI/i.test(sys) ||
    /Codex CLI is an open source project/i.test(sys) ||
    (/<permissions instructions>/i.test(sys) && /sandbox_mode/i.test(sys)) ||
    (tools.has("exec_command") && (tools.has("write_stdin") || tools.has("apply_patch"))) ||
    [...tools].some((n) => n.startsWith("mcp__codex_tui__"))
  ) {
    return { family: "codex", source: "fingerprint" }
  }

  // 2d. Gemini CLI
  if (
    /\bYou are Gemini CLI\b/i.test(sys) ||
    (/interactive CLI agent specializing in software engineering tasks/i.test(sys) &&
      tools.has("run_shell_command") && tools.has("replace")) ||
    (tools.has("run_shell_command") && tools.has("read_file") && tools.has("replace") && tools.has("list_directory"))
  ) {
    return { family: "gemini-cli", source: "fingerprint" }
  }

  return { family: "other", source: "default" }
}
