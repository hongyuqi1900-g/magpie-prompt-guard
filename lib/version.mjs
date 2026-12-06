import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
let version = "0.0.0"
try {
  const pkg = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8"))
  if (pkg?.version) version = String(pkg.version)
} catch {}

export const PLUGIN_VERSION = version
