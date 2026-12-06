// Optional Magpie gateway middleware (runs in Go's moejs sandbox).
// Purpose: scrub well-known client brand mentions from human-readable
// tools[].description strings on selected providers (e.g. agy-cli),
// without EVER modifying tool names, IDs, or JSON schema parameter keys.
//
// Controlled via Magpie plugin options:
// {
//   "scrubToolDescriptions": false,
//   "toolTargetProviders": ["agy-cli"],
//   "extraToolReplace": {},
//   "blockUpstream": false
// }

const DEFAULT_TOOL_REPLACEMENTS = [
  [/\bClaude\s+Code\b/gi, "the coding CLI"],
  [/\bClaude\s+Agent\s+SDK\b/gi, "the agent runtime"],
  [/\bAnthropic(?:'s)?\b/gi, "the provider"],
  [/\bCodex\s+CLI\b/gi, "this coding CLI"],
  [/\bOpenCode\b/gi, "this coding CLI"],
  [/\bCursor\s+IDE\b/gi, "the local IDE"],
  [/\bCursor(?:'s)?\s+Composer\b/gi, "the IDE assistant"],
  [/\bWindsurf\b/gi, "the local IDE"],
  [/\bCascade\b/gi, "the assistant"],
  [/\bCline\b/gi, "the assistant"],
  [/\bRoo\s+Code\b/gi, "the assistant"],
  [/\bKilo\s+Code\b/gi, "the assistant"],
  [/\bHermes\s+Agent\b/gi, "the assistant"],
  [/\bDeepSeek\s+Harness\b/gi, "the coding environment"],
  [/\bWorkBuddy\b/gi, "the workspace assistant"],
  [/\bOpenClaw\b/gi, "the assistant"],
  [/\bAutoClaw\b/gi, "the assistant"],
  [/\bOpenBot\b/gi, "the assistant"],
  [/\bGitHub\s+Copilot\b/gi, "the programming assistant"],
  [/\bTrae\s+AI\b/gi, "the coding assistant"],
  [/\bKiro\s+IDE\b/gi, "the local IDE"],
]

const PROTECTED_RE = /```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"'`)\]]+/g

function escapeRe(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function scrubText(text, extraPairs) {
  if (typeof text !== "string" || !text) return text
  PROTECTED_RE.lastIndex = 0
  let out = ""
  let last = 0
  let m
  let changed = false

  function applyChunk(chunk) {
    let cur = chunk
    for (let i = 0; i < DEFAULT_TOOL_REPLACEMENTS.length; i++) {
      const pair = DEFAULT_TOOL_REPLACEMENTS[i]
      pair[0].lastIndex = 0
      const next = cur.replace(pair[0], pair[1])
      if (next !== cur) {
        cur = next
        changed = true
      }
    }
    for (let i = 0; i < extraPairs.length; i++) {
      const pair = extraPairs[i]
      pair[0].lastIndex = 0
      const next = cur.replace(pair[0], pair[1])
      if (next !== cur) {
        cur = next
        changed = true
      }
    }
    return cur
  }

  while ((m = PROTECTED_RE.exec(text)) !== null) {
    const chunk = text.slice(last, m.index)
    if (chunk) out += applyChunk(chunk)
    out += m[0]
    last = m.index + m[0].length
  }
  const tail = text.slice(last)
  if (tail) out += applyChunk(tail)
  return changed ? out : text
}

function matchesProvider(options, provider) {
  if (!provider) return false
  const targets = Array.isArray(options.toolTargetProviders) && options.toolTargetProviders.length
    ? options.toolTargetProviders
    : ["agy-cli"]
  if (targets.includes("*")) return true
  const pid = String(provider.id || "")
  const acc = String(provider.account || "")
  return targets.includes(pid) || (acc && targets.includes(acc))
}

function buildExtraPairs(extra) {
  const out = []
  if (!extra || typeof extra !== "object") return out
  for (const [k, v] of Object.entries(extra)) {
    const key = String(k || "").trim()
    if (!key) continue
    out.push([new RegExp(escapeRe(key), "gi"), String(v ?? "")])
  }
  return out
}

export function onRequest(_body, ctx) {
  const options = ctx && ctx.options ? ctx.options : {}
  if (options.blockUpstream !== true) return
  if (ctx && typeof ctx.reject === "function") {
    return ctx.reject(
      418,
      "Prompt Guard blockUpstream test mode: prompt was captured and sanitized locally without forwarding upstream."
    )
  }
}

export function onProvider(body, ctx) {
  const options = ctx && ctx.options ? ctx.options : {}
  if (options.scrubToolDescriptions !== true) return
  if (!body || !Array.isArray(body.tools) || !body.tools.length) return
  if (!matchesProvider(options, ctx && ctx.provider)) return

  const extraPairs = buildExtraPairs(options.extraToolReplace)
  let changed = false

  const nextTools = body.tools.map((tool) => {
    if (!tool || typeof tool !== "object") return tool
    let copy = tool

    // Anthropic / OpenAI Responses style: tool.description
    if (typeof tool.description === "string") {
      const next = scrubText(tool.description, extraPairs)
      if (next !== tool.description) {
        copy = { ...copy, description: next }
        changed = true
      }
    }

    // OpenAI Chat Completions style: tool.function.description
    if (tool.function && typeof tool.function === "object" && typeof tool.function.description === "string") {
      const next = scrubText(tool.function.description, extraPairs)
      if (next !== tool.function.description) {
        copy = { ...copy, function: { ...tool.function, description: next } }
        changed = true
      }
    }

    // Gemini style: tool.functionDeclarations[].description
    if (Array.isArray(tool.functionDeclarations)) {
      let declChanged = false
      const nextDecls = tool.functionDeclarations.map((decl) => {
        if (!decl || typeof decl.description !== "string") return decl
        const next = scrubText(decl.description, extraPairs)
        if (next !== decl.description) {
          declChanged = true
          return { ...decl, description: next }
        }
        return decl
      })
      if (declChanged) {
        copy = { ...copy, functionDeclarations: nextDecls }
        changed = true
      }
    }

    return copy
  })

  if (!changed) return
  return { ...body, tools: nextTools }
}
