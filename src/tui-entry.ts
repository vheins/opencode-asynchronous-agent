/**
 * Combined TUI entry: one module exposing both host shapes.
 *
 * OpenCode V1 loads the TUI plugin through `default.tui`; OpenCode V2 loads it
 * through `default.setup`. Exporting both from a single bundle means the same
 * build serves either host, and the loader picks the field its version defines.
 */
import v1 from "./tui"
import v2 from "./tui-v2"

const plugin = {
  id: v1.id,
  tui: v1.tui,
  setup: v2.setup,
}

export default plugin
