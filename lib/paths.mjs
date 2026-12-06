import { homedir } from "node:os"
import { join } from "node:path"

export function resolveDataDir(options = {}) {
  const explicit = String(options.dataDir || process.env.PROMPT_GUARD_DATA_DIR || "").trim()
  if (explicit) return explicit
  const xdg = String(process.env.XDG_CONFIG_HOME || "").trim()
  if (xdg) return join(xdg, "magpie", "prompt-guard")
  return join(homedir(), ".config", "magpie", "prompt-guard")
}

export function rulesFile(options = {}) {
  return join(resolveDataDir(options), "rules.json")
}

export function tracesFile(options = {}) {
  return join(resolveDataDir(options), "traces.jsonl")
}
