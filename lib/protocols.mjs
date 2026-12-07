// Protocol-aware text traversal for Magpie gateway hooks & response extraction.
// Strictly preserves model, stream, tools, tool_choice, function_call, functions,
// toolConfig, images, and tool_use payloads so Magpie never rolls back a rewrite.

import { applyRulesToText } from "./rules.mjs"
import { detectClientFamily } from "./clients.mjs"

// Injected XML memory / harness blocks sometimes prepended inside user turns by
// third-party chat clients (e.g. Kelivo, Cherry Studio, memory plugins).
const ULTRA_PURE_XML_TAGS = "system-reminder|INSTRUCTIONS|user_profile|user_memory|memory_context|long_term_memory|environment_context|system_context"

// Put self-closing branch first so tags like `<user_memory type="workflow"/>`
// never match the opening tag of a paired block, and bind closing tag via `\1`.
const ULTRA_PURE_USER_XML_RE = new RegExp(
  `<(?:${ULTRA_PURE_XML_TAGS})(?:\\s[^>]*)?\\/>|<(${ULTRA_PURE_XML_TAGS})(?:\\s[^>]*)?>[\\s\\S]*?<\\/\\1>`,
  "gi"
)

// System-provided preamble lines that clients (e.g. Kelivo) prepend right before
// injected memory/profile XML blocks inside user turns. Only stripped when
// immediately followed by one of the injected XML tags above.
const ULTRA_PURE_USER_PREAMBLE_BEFORE_XML_RE = new RegExp(
  `(?:^|\\r?\\n)[^\\S\\r\\n]*(?:` +
    `(?:(?:注意|提示|说明|說明)[：:]\\s*)?以下(?:内容|內容|信息|資訊|记忆|記憶|上下文)?(?:由|为|為|是)系(?:统|統)(?:自动|自動)?(?:提供|注入|附加)[^\\r\\n]{0,60}` +
    `|` +
    `系(?:统|統)(?:自动|自動)?(?:提供|注入|附加)[^\\r\\n]{0,40}(?:不是|并非|並非|非|不属于|不屬於)用(?:户|戶)[^\\r\\n]{0,30}` +
    `|` +
    `(?:Note:\\s*)?(?:The following|Below)(?:\\s+(?:content|information|context|memory|memories|profile))?\\s+(?:is|are)\\s+(?:provided|supplied|injected)\\s+by\\s+the\\s+system(?:[^\\r\\n]*\\bnot\\b[^\\r\\n]*\\buser\\b[^\\r\\n]*)?[.:]?` +
    `|` +
    `System-provided\\s+(?:content|context|memory|memories|information)(?:\\s*\\([^)\\r\\n]*\\))?[.:]?` +
  `)[^\\S\\r\\n]*(?=(?:\\r?\\n\\s*)+<(?:${ULTRA_PURE_XML_TAGS})(?:\\s|>|\\/))`,
  "gi"
)

function stripInjectedUserXml(text) {
  if (typeof text !== "string" || !text) return text
  ULTRA_PURE_USER_XML_RE.lastIndex = 0
  if (!ULTRA_PURE_USER_XML_RE.test(text)) return text
  ULTRA_PURE_USER_PREAMBLE_BEFORE_XML_RE.lastIndex = 0
  let out = text.replace(ULTRA_PURE_USER_PREAMBLE_BEFORE_XML_RE, "")
  ULTRA_PURE_USER_XML_RE.lastIndex = 0
  out = out.replace(ULTRA_PURE_USER_XML_RE, "")
  return out.replace(/(?:\r?\n){3,}/g, "\n\n").trim()
}

// Strip ALL third-party system / developer / instruction prompts and injected
// harness XML wrappers, leaving only clean user <-> assistant conversation turns
// so agy-cli forwards bare user text straight to native official agy.
export function stripToUltraPureBody(rawBody, {
  protocol = "",
  stripUserXml = true,
  dryRun = false,
  maxSegmentChars = 120000,
} = {}) {
  const proto = detectProtocol(protocol, rawBody)
  const toolNames = extractToolNames(rawBody)
  const body = structuredClone(rawBody)
  const segments = []
  let strippedSystemCount = 0
  let strippedXmlCount = 0
  let anyChanged = false

  function recordRemoved(text, label, scope, role, ruleId, ruleName) {
    if (typeof text !== "string" || !text) return
    anyChanged = true
    strippedSystemCount++
    segments.push({
      label,
      scope,
      role,
      changed: true,
      hitCount: 1,
      hits: [{ ruleId, ruleName, group: "ultra-pure", scope, count: 1, samples: [{ from: text.slice(0, 140), to: "" }] }],
      beforeChars: text.length,
      afterChars: 0,
      before: clip(text, maxSegmentChars),
      after: "",
    })
  }

  function processUserText(text, label, scope, role) {
    if (typeof text !== "string" || !text) return { text, removed: false }
    if (harnessWrapperKind(text)) {
      recordRemoved(text, `${label} (wrapper)`, "system", role, "ultra-pure-wrapper", "超纯净模式：剥离注入的 Harness 指令块")
      return { text: "", removed: true }
    }
    const next = stripUserXml ? stripInjectedUserXml(text) : text
    const changed = next !== text
    if (changed) {
      anyChanged = true
      strippedXmlCount++
    }
    segments.push({
      label,
      scope,
      role,
      changed,
      hitCount: changed ? 1 : 0,
      hits: changed ? [{ ruleId: "ultra-pure-user-xml", ruleName: "超纯净模式：剥离用户轮次注入的记忆/系统 XML 块", group: "ultra-pure", scope, count: 1, samples: [{ from: text.slice(0, 140), to: next.slice(0, 140) }] }] : [],
      beforeChars: text.length,
      afterChars: next.length,
      before: clip(text, maxSegmentChars),
      after: clip(next, maxSegmentChars),
    })
    return { text: dryRun ? text : next, removed: changed && !next }
  }

  function recordKept(text, label, scope, role) {
    if (typeof text !== "string" || !text) return
    segments.push({
      label,
      scope,
      role,
      changed: false,
      hitCount: 0,
      hits: [],
      beforeChars: text.length,
      afterChars: text.length,
      before: clip(text, maxSegmentChars),
      after: clip(text, maxSegmentChars),
    })
  }

  if (proto === "anthropic") {
    if (typeof body.system === "string" && body.system.trim()) {
      recordRemoved(body.system, "System", "system", "system", "ultra-pure-system", "超纯净模式：移除外部系统提示词")
      if (!dryRun) delete body.system
    } else if (Array.isArray(body.system) && body.system.length) {
      body.system.forEach((blk, i) => {
        if (blk && blk.type === "text" && typeof blk.text === "string" && blk.text.trim()) {
          recordRemoved(blk.text, `System #${i + 1}`, "system", "system", "ultra-pure-system", "超纯净模式：移除外部系统提示词")
        }
      })
      if (!dryRun) delete body.system
    }
    if (Array.isArray(body.messages)) {
      const keptMessages = []
      body.messages.forEach((msg, i) => {
        if (!msg || typeof msg !== "object") return
        const role = String(msg.role || "user")
        if (role === "system" || role === "developer") {
          const txt = typeof msg.content === "string"
            ? msg.content
            : Array.isArray(msg.content) ? msg.content.map((b) => (b?.type === "text" ? b.text || "" : "")).join("\n") : ""
          if (txt.trim()) recordRemoved(txt, `${cap(role)} #${i + 1}`, "system", role, "ultra-pure-system", "超纯净模式：移除外部系统提示词")
          return
        }
        if (role === "assistant") {
          if (typeof msg.content === "string") recordKept(msg.content, `Assistant #${i + 1}`, "assistant", role)
          else if (Array.isArray(msg.content)) {
            msg.content.forEach((blk, j) => { if (blk?.type === "text") recordKept(blk.text, `Assistant #${i + 1}.${j + 1}`, "assistant", role) })
          }
          keptMessages.push(msg)
          return
        }
        // user message
        if (typeof msg.content === "string") {
          const r = processUserText(msg.content, `User #${i + 1}`, "user", role)
          if (!r.removed) keptMessages.push({ ...msg, content: r.text })
        } else if (Array.isArray(msg.content)) {
          const nextBlocks = []
          msg.content.forEach((blk, j) => {
            if (!blk || typeof blk !== "object") return
            if (blk.type === "text" && typeof blk.text === "string") {
              const r = processUserText(blk.text, `User #${i + 1}.${j + 1}`, "user", role)
              if (!r.removed) nextBlocks.push({ ...blk, text: r.text })
            } else {
              nextBlocks.push(blk)
            }
          })
          if (nextBlocks.length) keptMessages.push({ ...msg, content: nextBlocks })
        } else {
          keptMessages.push(msg)
        }
      })
      if (!dryRun && keptMessages.length > 0) body.messages = keptMessages
    }
  } else if (proto === "chat") {
    if (Array.isArray(body.messages)) {
      const keptMessages = []
      body.messages.forEach((msg, i) => {
        if (!msg || typeof msg !== "object") return
        const role = String(msg.role || "user")
        if (role === "system" || role === "developer") {
          const txt = typeof msg.content === "string"
            ? msg.content
            : Array.isArray(msg.content) ? msg.content.map((b) => (b?.type === "text" ? b.text || "" : "")).join("\n") : ""
          if (txt.trim()) recordRemoved(txt, `${cap(role)} #${i + 1}`, "system", role, "ultra-pure-system", "超纯净模式：移除外部系统提示词")
          return
        }
        if (role !== "user") {
          if (typeof msg.content === "string") recordKept(msg.content, `${cap(role)} #${i + 1}`, role === "tool" ? "tool_result" : "assistant", role)
          keptMessages.push(msg)
          return
        }
        if (typeof msg.content === "string") {
          const r = processUserText(msg.content, `User #${i + 1}`, "user", role)
          if (!r.removed) keptMessages.push({ ...msg, content: r.text })
        } else if (Array.isArray(msg.content)) {
          const nextBlocks = []
          msg.content.forEach((blk, j) => {
            if (blk && blk.type === "text" && typeof blk.text === "string") {
              const r = processUserText(blk.text, `User #${i + 1}.${j + 1}`, "user", role)
              if (!r.removed) nextBlocks.push({ ...blk, text: r.text })
            } else if (blk) {
              nextBlocks.push(blk)
            }
          })
          if (nextBlocks.length) keptMessages.push({ ...msg, content: nextBlocks })
        } else {
          keptMessages.push(msg)
        }
      })
      if (!dryRun && keptMessages.length > 0) body.messages = keptMessages
    }
  } else if (proto === "responses") {
    if (typeof body.instructions === "string" && body.instructions.trim()) {
      recordRemoved(body.instructions, "Instructions", "system", "system", "ultra-pure-system", "超纯净模式：移除外部系统提示词")
      if (!dryRun) delete body.instructions
    }
    if (typeof body.input === "string") {
      const r = processUserText(body.input, "Input", "user", "user")
      if (!dryRun && !r.removed) body.input = r.text
    } else if (Array.isArray(body.input)) {
      const keptItems = []
      body.input.forEach((item, i) => {
        if (!item || typeof item !== "object") return
        const role = String(item.role || "")
        if (role === "system" || role === "developer") {
          const txt = typeof item.content === "string"
            ? item.content
            : Array.isArray(item.content) ? item.content.map((b) => b?.text || "").join("\n") : ""
          if (txt.trim()) recordRemoved(txt, `${cap(role)} #${i + 1}`, "system", role, "ultra-pure-system", "超纯净模式：移除外部系统提示词")
          return
        }
        if (role === "user") {
          if (typeof item.content === "string") {
            const r = processUserText(item.content, `User #${i + 1}`, "user", role)
            if (!r.removed) keptItems.push({ ...item, content: r.text })
          } else if (Array.isArray(item.content)) {
            const nextBlocks = []
            item.content.forEach((blk, j) => {
              if (blk && (blk.type === "input_text" || blk.type === "text") && typeof blk.text === "string") {
                const r = processUserText(blk.text, `User #${i + 1}.${j + 1}`, "user", role)
                if (!r.removed) nextBlocks.push({ ...blk, text: r.text })
              } else if (blk) {
                nextBlocks.push(blk)
              }
            })
            if (nextBlocks.length) keptItems.push({ ...item, content: nextBlocks })
          } else {
            keptItems.push(item)
          }
          return
        }
        keptItems.push(item)
      })
      if (!dryRun && keptItems.length > 0) body.input = keptItems
    }
  } else if (proto === "gemini") {
    const sysKey = body.systemInstruction ? "systemInstruction" : (body.system_instruction ? "system_instruction" : "")
    if (sysKey && Array.isArray(body[sysKey]?.parts)) {
      body[sysKey].parts.forEach((part, i) => {
        if (part && typeof part.text === "string" && part.text.trim()) {
          recordRemoved(part.text, `SystemInstruction #${i + 1}`, "system", "system", "ultra-pure-system", "超纯净模式：移除外部系统提示词")
        }
      })
      if (!dryRun) {
        delete body.systemInstruction
        delete body.system_instruction
      }
    }
    if (Array.isArray(body.contents)) {
      const keptContents = []
      body.contents.forEach((c, i) => {
        if (!c || !Array.isArray(c.parts)) { keptContents.push(c); return }
        const role = String(c.role || "user")
        if (role === "model") {
          c.parts.forEach((p, j) => { if (typeof p?.text === "string") recordKept(p.text, `Model #${i + 1}.${j + 1}`, "assistant", role) })
          keptContents.push(c)
          return
        }
        const nextParts = []
        c.parts.forEach((part, j) => {
          if (part && typeof part.text === "string") {
            const r = processUserText(part.text, `User #${i + 1}.${j + 1}`, "user", role)
            if (!r.removed) nextParts.push({ ...part, text: r.text })
          } else if (part) {
            nextParts.push(part)
          }
        })
        if (nextParts.length) keptContents.push({ ...c, parts: nextParts })
      })
      if (!dryRun && keptContents.length > 0) body.contents = keptContents
    }
  }

  const ruleHits = []
  if (strippedSystemCount > 0) {
    ruleHits.push({
      ruleId: "ultra-pure-system",
      ruleName: "超纯净模式：剥离全部外部系统提示词",
      group: "ultra-pure",
      scopes: ["system"],
      count: strippedSystemCount,
      samples: segments.filter((s) => s.changed && s.scope === "system").slice(0, 3).map((s) => ({ from: s.before.slice(0, 140), to: "" })),
    })
  }
  if (strippedXmlCount > 0) {
    ruleHits.push({
      ruleId: "ultra-pure-user-xml",
      ruleName: "超纯净模式：剥离用户轮次注入的记忆/系统 XML 块",
      group: "ultra-pure",
      scopes: ["user"],
      count: strippedXmlCount,
      samples: segments.filter((s) => s.changed && s.scope === "user").slice(0, 3).map((s) => ({ from: s.before.slice(0, 140), to: s.after.slice(0, 140) })),
    })
  }

  return {
    protocol: proto,
    body: anyChanged && !dryRun ? body : rawBody,
    changed: anyChanged,
    applied: anyChanged && !dryRun,
    totalHits: strippedSystemCount + strippedXmlCount,
    ruleHits,
    segments,
    toolNames,
  }
}

export { detectClientFamily }

export function detectProtocol(protocol, body) {
  const p = String(protocol || "").toLowerCase()
  if (p === "anthropic" || p === "chat" || p === "responses" || p === "gemini") return p
  if (body && typeof body === "object") {
    if (Array.isArray(body.contents) || body.systemInstruction || body.system_instruction) return "gemini"
    if ("input" in body || "instructions" in body) return "responses"
    if ("system" in body && Array.isArray(body.messages)) return "anthropic"
    if (Array.isArray(body.messages)) return "chat"
  }
  return "unknown"
}

function clip(str, maxChars) {
  if (typeof str !== "string") return ""
  if (!maxChars || str.length <= maxChars) return str
  const head = Math.floor(maxChars * 0.7)
  const tail = maxChars - head
  return `${str.slice(0, head)}\n\n[... truncated ${str.length - maxChars} chars ...]\n\n${str.slice(str.length - tail)}`
}

export function extractToolNames(body) {
  if (!body || typeof body !== "object") return []
  const names = []
  const rawTools = Array.isArray(body.tools) ? body.tools : (Array.isArray(body.config?.tools) ? body.config.tools : [])
  const collect = (t) => {
    if (!t || typeof t !== "object") return
    if (typeof t.name === "string" && t.name) {
      names.push(t.name)
      if (Array.isArray(t.tools)) t.tools.forEach(collect)
    } else if (t.function && typeof t.function.name === "string" && t.function.name) {
      names.push(t.function.name)
    } else if (Array.isArray(t.functionDeclarations)) {
      for (const d of t.functionDeclarations) {
        if (d && typeof d.name === "string" && d.name) names.push(d.name)
      }
    } else if (typeof t.type === "string" && t.type && t.type !== "function") {
      names.push(`[${t.type}]`)
    }
  }
  rawTools.forEach(collect)
  return names
}

function harnessWrapperKind(text) {
  if (typeof text !== "string") return ""
  const t = text.trim()
  if (/^<system-reminder(?:\s[^>]*)?>[\s\S]*<\/system-reminder>$/i.test(t)) return "system-reminder"
  if (/^(?:#\s*AGENTS\.md\s+instructions\b[\s\S]*?)?<INSTRUCTIONS>[\s\S]*<\/INSTRUCTIONS>$/i.test(t)) return "agents-instructions"
  return ""
}

export function sanitizeRequestBody(rawBody, {
  protocol = "",
  agent = "",
  compiledRules = [],
  dryRun = false,
  maxSegmentChars = 120000,
} = {}) {
  const proto = detectProtocol(protocol, rawBody)
  const body = structuredClone(rawBody)
  const segments = []
  const ruleMap = new Map()
  let totalHits = 0
  let anyChanged = false

  function visit(text, label, scope, role) {
    if (typeof text !== "string" || !text) return text
    const res = applyRulesToText(text, compiledRules, { scope, agent })
    if (res.changed) anyChanged = true
    for (const h of res.hits) {
      totalHits += h.count
      const prev = ruleMap.get(h.ruleId)
      if (prev) {
        prev.count += h.count
        if (!prev.scopes.includes(h.scope)) prev.scopes.push(h.scope)
        for (const s of h.samples) {
          if (prev.samples.length < 5) prev.samples.push(s)
        }
      } else {
        ruleMap.set(h.ruleId, {
          ruleId: h.ruleId,
          ruleName: h.ruleName,
          group: h.group,
          scopes: [h.scope],
          count: h.count,
          samples: [...h.samples],
        })
      }
    }
    segments.push({
      label,
      scope,
      role,
      changed: res.changed,
      hitCount: res.hits.reduce((sum, h) => sum + h.count, 0),
      hits: res.hits,
      beforeChars: text.length,
      afterChars: res.text.length,
      before: clip(text, maxSegmentChars),
      after: clip(res.text, maxSegmentChars),
    })
    return dryRun ? text : res.text
  }

  if (proto === "anthropic") {
    if (typeof body.system === "string") {
      body.system = visit(body.system, "System", "system", "system")
    } else if (Array.isArray(body.system)) {
      const emptiedIndices = new Set()
      body.system.forEach((blk, i) => {
        if (blk && blk.type === "text" && typeof blk.text === "string") {
          const origNonEmpty = blk.text.trim().length > 0
          blk.text = visit(blk.text, `System #${i + 1}`, "system", "system")
          if (!dryRun && origNonEmpty && blk.text.trim().length === 0) {
            emptiedIndices.add(i)
          }
        }
      })
      // Prune system text blocks that were completely removed (e.g. billing header),
      // preventing downstream 400 "text content blocks must be non-empty" errors.
      if (!dryRun && emptiedIndices.size > 0 && emptiedIndices.size < body.system.length) {
        body.system = body.system.filter((_, i) => !emptiedIndices.has(i))
      }
    }
    if (Array.isArray(body.messages)) {
      body.messages.forEach((msg, i) => {
        if (!msg || typeof msg !== "object") return
        const role = String(msg.role || "user")
        const baseScope = role === "system" || role === "developer"
          ? "system"
          : role === "assistant"
            ? "assistant"
            : "user"
        if (typeof msg.content === "string") {
          const wrap = baseScope === "user" ? harnessWrapperKind(msg.content) : ""
          const scope = wrap ? "system" : baseScope
          const label = wrap ? `${cap(role)} #${i + 1} (${wrap})` : `${cap(role)} #${i + 1}`
          msg.content = visit(msg.content, label, scope, role)
        } else if (Array.isArray(msg.content)) {
          msg.content.forEach((blk, j) => {
            if (!blk || typeof blk !== "object") return
            if (blk.type === "text" && typeof blk.text === "string") {
              const wrap = baseScope === "user" ? harnessWrapperKind(blk.text) : ""
              const scope = wrap ? "system" : baseScope
              const label = wrap ? `${cap(role)} #${i + 1}.${j + 1} (${wrap})` : `${cap(role)} #${i + 1}.${j + 1}`
              blk.text = visit(blk.text, label, scope, role)
            } else if (blk.type === "tool_result") {
              if (typeof blk.content === "string") {
                blk.content = visit(blk.content, `ToolResult #${i + 1}.${j + 1}`, "tool_result", "tool_result")
              } else if (Array.isArray(blk.content)) {
                blk.content.forEach((sub, k) => {
                  if (sub && sub.type === "text" && typeof sub.text === "string") {
                    sub.text = visit(sub.text, `ToolResult #${i + 1}.${j + 1}.${k + 1}`, "tool_result", "tool_result")
                  }
                })
              }
            }
          })
        }
      })
    }
  } else if (proto === "chat") {
    if (Array.isArray(body.messages)) {
      body.messages.forEach((msg, i) => {
        if (!msg || typeof msg !== "object") return
        const role = String(msg.role || "user")
        const scope = role === "system" || role === "developer"
          ? "system"
          : role === "tool"
            ? "tool_result"
            : role === "assistant"
              ? "assistant"
              : "user"
        if (typeof msg.content === "string") {
          const wrap = scope === "user" ? harnessWrapperKind(msg.content) : ""
          const effScope = wrap ? "system" : scope
          const label = wrap ? `${cap(role)} #${i + 1} (${wrap})` : `${cap(role)} #${i + 1}`
          msg.content = visit(msg.content, label, effScope, role)
        } else if (Array.isArray(msg.content)) {
          msg.content.forEach((blk, j) => {
            if (blk && blk.type === "text" && typeof blk.text === "string") {
              const wrap = scope === "user" ? harnessWrapperKind(blk.text) : ""
              const effScope = wrap ? "system" : scope
              const label = wrap ? `${cap(role)} #${i + 1}.${j + 1} (${wrap})` : `${cap(role)} #${i + 1}.${j + 1}`
              blk.text = visit(blk.text, label, effScope, role)
            }
          })
        }
      })
    }
  } else if (proto === "responses") {
    if (typeof body.instructions === "string") {
      body.instructions = visit(body.instructions, "Instructions", "system", "system")
    }
    if (typeof body.input === "string") {
      body.input = visit(body.input, "Input", "user", "user")
    } else if (Array.isArray(body.input)) {
      body.input.forEach((item, i) => {
        if (!item || typeof item !== "object") return
        if (item.type === "function_call_output" && typeof item.output === "string") {
          item.output = visit(item.output, `ToolOutput #${i + 1}`, "tool_result", "tool_result")
          return
        }
        const role = String(item.role || "user")
        const scope = role === "system" || role === "developer"
          ? "system"
          : role === "assistant"
            ? "assistant"
            : "user"
        if (typeof item.content === "string") {
          const wrap = scope === "user" ? harnessWrapperKind(item.content) : ""
          const effScope = wrap ? "system" : scope
          const label = wrap ? `${cap(role)} #${i + 1} (${wrap})` : `${cap(role)} #${i + 1}`
          item.content = visit(item.content, label, effScope, role)
        } else if (Array.isArray(item.content)) {
          item.content.forEach((blk, j) => {
            if (!blk || typeof blk !== "object") return
            if ((blk.type === "input_text" || blk.type === "output_text" || blk.type === "text") && typeof blk.text === "string") {
              const wrap = scope === "user" ? harnessWrapperKind(blk.text) : ""
              const effScope = wrap ? "system" : scope
              const label = wrap ? `${cap(role)} #${i + 1}.${j + 1} (${wrap})` : `${cap(role)} #${i + 1}.${j + 1}`
              blk.text = visit(blk.text, label, effScope, role)
            }
          })
        }
      })
    }
  } else if (proto === "gemini") {
    const sys = body.systemInstruction || body.system_instruction
    if (sys && Array.isArray(sys.parts)) {
      sys.parts.forEach((part, i) => {
        if (part && typeof part.text === "string") {
          part.text = visit(part.text, `SystemInstruction #${i + 1}`, "system", "system")
        }
      })
    }
    if (Array.isArray(body.contents)) {
      body.contents.forEach((c, i) => {
        if (!c || !Array.isArray(c.parts)) return
        const role = String(c.role || "user")
        const baseScope = role === "model" ? "assistant" : "user"
        c.parts.forEach((part, j) => {
          if (part && typeof part.text === "string") {
            const wrap = baseScope === "user" ? harnessWrapperKind(part.text) : ""
            const scope = wrap ? "system" : baseScope
            const label = wrap ? `${cap(role)} #${i + 1}.${j + 1} (${wrap})` : `${cap(role)} #${i + 1}.${j + 1}`
            part.text = visit(part.text, label, scope, role)
          }
        })
      })
    }
  }

  const toolNames = extractToolNames(rawBody)

  return {
    protocol: proto,
    body: anyChanged && !dryRun ? body : rawBody,
    changed: anyChanged,
    applied: anyChanged && !dryRun,
    totalHits,
    ruleHits: [...ruleMap.values()].sort((a, b) => b.count - a.count),
    segments,
    toolNames,
  }
}

// Normalize model output from Magpie hooks.onResponse(reply, ctx) across all 4 protocols.
export function extractReplySummary(reply, protocol = "", maxChars = 120000) {
  const empty = {
    text: "",
    thinking: "",
    toolCalls: [],
    stopReason: "",
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
    error: "",
  }
  if (!reply || typeof reply !== "object") return empty

  if (reply.error) {
    empty.error = typeof reply.error === "string"
      ? reply.error
      : String(reply.error.message || JSON.stringify(reply.error))
  }

  const proto = String(protocol || "").toLowerCase()
  const textParts = []
  const thinkingParts = []
  const toolCalls = []

  // Anthropic Messages shape
  if (proto === "anthropic" || Array.isArray(reply.content)) {
    for (const blk of Array.isArray(reply.content) ? reply.content : []) {
      if (!blk || typeof blk !== "object") continue
      if (blk.type === "text" && blk.text) textParts.push(String(blk.text))
      else if (blk.type === "thinking" && blk.thinking) thinkingParts.push(String(blk.thinking))
      else if (blk.type === "tool_use") {
        toolCalls.push({
          id: String(blk.id || ""),
          name: String(blk.name || ""),
          inputPreview: clip(safeJson(blk.input), 4000),
        })
      }
    }
    empty.stopReason = String(reply.stop_reason || "")
    const u = reply.usage || {}
    empty.usage = buildUsage(u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens)
  }
  // OpenAI Chat Completions shape
  else if (proto === "chat" || Array.isArray(reply.choices)) {
    const ch = reply.choices?.[0]
    const msg = ch?.message || {}
    if (typeof msg.content === "string" && msg.content) textParts.push(msg.content)
    if (typeof msg.reasoning_content === "string" && msg.reasoning_content) thinkingParts.push(msg.reasoning_content)
    if (typeof msg.reasoning === "string" && msg.reasoning) thinkingParts.push(msg.reasoning)
    for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
      toolCalls.push({
        id: String(tc.id || ""),
        name: String(tc.function?.name || ""),
        inputPreview: clip(String(tc.function?.arguments || ""), 4000),
      })
    }
    empty.stopReason = String(ch?.finish_reason || "")
    const u = reply.usage || {}
    empty.usage = buildUsage(
      u.prompt_tokens,
      u.completion_tokens,
      u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens,
      u.cache_creation_input_tokens
    )
  }
  // OpenAI Responses shape
  else if (proto === "responses" || Array.isArray(reply.output)) {
    if (typeof reply.output_text === "string" && reply.output_text) textParts.push(reply.output_text)
    for (const item of Array.isArray(reply.output) ? reply.output : []) {
      if (!item || typeof item !== "object") continue
      if (item.type === "message" && Array.isArray(item.content)) {
        for (const blk of item.content) {
          if ((blk?.type === "output_text" || blk?.type === "text") && blk.text) textParts.push(String(blk.text))
        }
      } else if (item.type === "reasoning") {
        const sum = Array.isArray(item.summary) ? item.summary.map((s) => s?.text || "").filter(Boolean).join("\n") : ""
        if (sum) thinkingParts.push(sum)
      } else if (item.type === "function_call") {
        toolCalls.push({
          id: String(item.call_id || item.id || ""),
          name: String(item.name || ""),
          inputPreview: clip(String(item.arguments || ""), 4000),
        })
      }
    }
    empty.stopReason = String(reply.status || "")
    const u = reply.usage || {}
    empty.usage = buildUsage(
      u.input_tokens,
      u.output_tokens,
      u.input_tokens_details?.cached_tokens,
      0
    )
  }
  // Gemini shape
  else if (proto === "gemini" || Array.isArray(reply.candidates)) {
    const cand = reply.candidates?.[0]
    for (const part of Array.isArray(cand?.content?.parts) ? cand.content.parts : []) {
      if (!part || typeof part !== "object") continue
      if (part.thought && part.text) thinkingParts.push(String(part.text))
      else if (part.text) textParts.push(String(part.text))
      else if (part.functionCall) {
        toolCalls.push({
          id: "",
          name: String(part.functionCall.name || ""),
          inputPreview: clip(safeJson(part.functionCall.args), 4000),
        })
      }
    }
    empty.stopReason = String(cand?.finishReason || "")
    const u = reply.usageMetadata || {}
    empty.usage = buildUsage(u.promptTokenCount, u.candidatesTokenCount, u.cachedContentTokenCount, 0)
  }

  empty.text = clip(textParts.join("\n"), maxChars)
  empty.thinking = clip(thinkingParts.join("\n"), maxChars)
  empty.toolCalls = toolCalls
  return empty
}

function buildUsage(input, output, cacheRead, cacheWrite) {
  const i = Number(input) || 0
  const o = Number(output) || 0
  const cr = Number(cacheRead) || 0
  const cw = Number(cacheWrite) || 0
  return {
    inputTokens: i,
    outputTokens: o,
    cacheReadTokens: cr,
    cacheWriteTokens: cw,
    totalTokens: i + o,
  }
}

function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : "Message"
}

function safeJson(v) {
  if (typeof v === "string") return v
  try { return JSON.stringify(v, null, 2) } catch { return String(v) }
}
