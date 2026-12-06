// OpenCode / Magpie plugin host entry.
// Starts the local HTTP + SSE control-plane server consumed by Magpie's
// proxied sidebar page (`page/index.html` -> `window.magpie.service`).
// Registers no provider.

import { serve } from "./service.mjs"

let started = null

function ensureStarted(options = {}) {
  if (!started) {
    started = serve(options)
    started.ready.then((port) => {
      if (port) console.log(`[prompt-guard] console listening on http://127.0.0.1:${port}`)
    })
  }
  return started
}

export default {
  id: "prompt-guard",
  server: async (_input, options) => {
    ensureStarted(options || {})
    return {}
  },
}
