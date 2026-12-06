import test from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_RULES,
  RULE_GROUPS,
  applyRulesToText,
  compileRules,
  defaultConfig,
  mergeConfig,
  validateRule,
} from "../lib/rules.mjs"

test("covers all 12 client rule groups and all built-in rules compile cleanly", () => {
  assert.equal(RULE_GROUPS.length, 12)
  const cfg = defaultConfig()
  for (const r of cfg.rules) {
    assert.equal(validateRule(r).ok, true, `rule ${r.id} should be valid`)
  }
  const compiled = compileRules(cfg.rules)
  assert.ok(compiled.length >= 45, "expected comprehensive active preset rules across all major clients")
})

test("sanitizes Claude Code prompt while preserving fenced code blocks, inline code, and URLs", () => {
  const compiled = compileRules(DEFAULT_RULES)
  const input = [
    "x-anthropic-billing-header: cc_version=2.1.325; cc_entrypoint=cli; cch=abc;",
    "You are Claude Code, Anthropic's official CLI for Claude.",
    "You are an interactive agent that helps users with software engineering tasks.",
    "Built on Anthropic's Claude Agent SDK.",
    "Claude Code helps edit files.",
    "Inline `Claude Code` and `Anthropic` stay intact.",
    "```bash",
    'echo "Claude Code by Anthropic"',
    "```",
    "Docs: https://docs.anthropic.com/en/docs/claude-code",
  ].join("\n")

  const res = applyRulesToText(input, compiled, { scope: "system", agent: "claude-code" })
  assert.equal(res.changed, true)
  assert.doesNotMatch(res.text, /x-anthropic-billing-header/i)
  assert.doesNotMatch(res.text, /official CLI for Claude/i)
  assert.doesNotMatch(res.text, /Claude Agent SDK/i)
  assert.match(res.text, /the coding CLI helps edit files\./)
  assert.match(res.text, /Inline `Claude Code` and `Anthropic` stay intact\./)
  assert.match(res.text, /echo "Claude Code by Anthropic"/)
  assert.match(res.text, /https:\/\/docs\.anthropic\.com\/en\/docs\/claude-code/)
})

test("tolerates zero-width invisible characters and line wraps in phrase rules", () => {
  const compiled = compileRules(DEFAULT_RULES)
  const cloaked = "You\u200b are\n  Her\u2060mes  Agent,\n an intelligent AI\u200b assistant created by Nous Research."
  const res = applyRulesToText(cloaked, compiled, { scope: "system" })
  assert.equal(res.changed, true)
  assert.doesNotMatch(res.text, /Hermes/i)
  assert.doesNotMatch(res.text, /Nous Research/i)
})

test("handles all major coding & chat clients across preset groups", () => {
  const compiled = compileRules(DEFAULT_RULES)
  const cases = [
    ["You are Codex, a coding agent based on GPT-5.", /Codex|GPT-5/i],
    ["You are a coding agent running in the Codex CLI. Codex CLI is an open source project led by OpenAI.", /Codex CLI|OpenAI/i],
    ["# Codex desktop context\nYou are running inside the Codex (desktop) app", /Codex/i],
    ["You are OpenCode, the best coding agent on the planet.", /OpenCode/i],
    ["You operate exclusively in Cursor, the world's best IDE.", /Cursor/i],
    ["You are Cline, a highly skilled software engineer.", /\bCline\b/i],
    ["You are Roo Code. You are Kilo Code.", /Roo Code|Kilo Code/i],
    ["You are Cascade, a powerful agentic AI coding assistant designed by the Windsurf engineering team.", /Cascade|Windsurf/i],
    ["You are Trae. You are Kiro. You are GitHub Copilot. You are Zed.", /Trae|Kiro|GitHub Copilot|Zed/i],
    ["You are a coding assistant running inside pi, a coding agent harness.", /inside pi|coding agent harness/i],
    ["RFC 2119 keywords: MUST, REQUIRED, SHOULD, RECOMMENDED, MAY, OPTIONAL.", /RFC 2119 keywords:/i],
    ["You are an AI agent powered by DeepSeek Harness.\nThe browser provides no implicit DOM, route, or screenshot context.", /DeepSeek Harness|provides no implicit/i],
    ["This conversation is powered by gemini-4-carbon-high.", /gemini-4-carbon-high/i],
    ["You are OpenClaw. You are AutoClaw. You are WorkBuddy.", /OpenClaw|AutoClaw|WorkBuddy/i],
    ["You are Aider. You are goose. You are Amp. You are Droid. You are Gemini CLI. You are Qwen Code. You are Kimi CLI. You are Devin. You are OpenHands. You are OpenBot.", /Aider|goose|\bAmp\b|Droid|Gemini CLI|Qwen Code|Kimi CLI|Devin|OpenHands|OpenBot/i],
    ["You are Cherry Studio. You are LobeChat. You are Open WebUI. You are ChatBox. You are Raycast AI. You are Alma.", /Cherry Studio|LobeChat|Open WebUI|ChatBox|Raycast AI|Alma/i],
  ]
  for (const [sample, forbidden] of cases) {
    const res = applyRulesToText(sample, compiled, { scope: "system" })
    assert.equal(res.changed, true, `expected match for: ${sample}`)
    assert.doesNotMatch(res.text, forbidden, `expected scrubbed output for: ${sample} -> got: ${res.text}`)
  }
})

test("WorkBuddy powered-by rule is idempotent and does not re-match after replacement", () => {
  const compiled = compileRules(DEFAULT_RULES)
  const once = applyRulesToText("This conversation is powered by GLM-5.3 · AutoClaw.", compiled, { scope: "user" })
  assert.equal(once.text, "This conversation is powered by an AI model.")
  const twice = applyRulesToText(once.text, compiled, { scope: "user" })
  assert.equal(twice.changed, false)
})

test("generic-harness rules are opt-in and work when enabled", () => {
  const cfg = defaultConfig()
  const genericInput = "<openbot-developer-instructions>You are CustomBot, an official CLI tool.</openbot-developer-instructions>"
  const offRes = applyRulesToText(genericInput, compileRules(cfg.rules), { scope: "system" })
  assert.equal(offRes.changed, false)

  const enabledRules = cfg.rules.map((r) => r.group === "generic-harness" ? { ...r, enabled: true } : r)
  const onRes = applyRulesToText(genericInput, compileRules(enabledRules), { scope: "system" })
  assert.equal(onRes.changed, true)
  assert.match(onRes.text, /<caller_instructions>/)
  assert.match(onRes.text, /<\/caller_instructions>/)
  assert.doesNotMatch(onRes.text, /CustomBot/)
})

test("mergeConfig preserves explicit builtin deletions and rejects invalid regex safely", () => {
  assert.equal(validateRule({ id: "bad", mode: "regex", pattern: "[unclosed" }).ok, false)
  const merged = mergeConfig({
    enabled: true,
    mode: "dry-run",
    deletedBuiltins: ["cc-vendor-name"],
    rules: [{ id: "my-custom", name: "Secret", group: "custom", mode: "literal", pattern: "ProjectX", replacement: "App", scopes: ["system", "user"] }],
  })
  assert.equal(merged.mode, "dry-run")
  assert.equal(merged.rules.some((r) => r.id === "cc-vendor-name"), false)
  assert.equal(merged.rules.some((r) => r.id === "my-custom"), true)
})
