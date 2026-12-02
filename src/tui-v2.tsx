/**
 * OpenCode V2 TUI entry for the asynchronous-agent monitor.
 *
 * V2 TUI plugins are `{ id, setup(context) }` and place UI with `context.slot`.
 * The components live in `tui.tsx` and target the V1 TUI API, so this file wraps
 * them with `createV2Api` and mounts them into the V2 slot tree:
 * - `sidebar.content`     → the full `Overview` sidebar (session info + agents)
 * - `prompt.footer.status` → the compact `ResponsiveDock` status line
 *
 * V1 rendered the dock at `app_bottom` (a persistent bottom line) and hid it
 * while its sidebar was open. V2 has no `app_bottom` and its sidebar owns its
 * own footer, so the dock becomes the prompt-footer status line and always
 * renders (`sidebarVisible={false}`); the detailed cards live in the sidebar.
 *
 * Both hosts share one component tree; only the host glue differs.
 *
 * Components are mounted as JSX (`<Overview .../>`), never called as plain
 * functions: their hooks (`createMemo`, `createSignal`, `useTerminalDimensions`)
 * need a Solid reactive owner that only exists when rendered through the tree.
 */
import { subagentToasts } from "./tui"
import { Overview, ResponsiveDock } from "./tui"
import { createV2Api } from "./tui-v2-adapter"

/** Shared prompt-footer input: `sessionID` is optional outside a session view. */
type FooterInput = { sessionID?: string }

/** V2 TUI plugin module; `setup` receives the V2 `Context`. */
const plugin = {
  id: "opencode-asynchronous-agent.tui",
  setup: async (context: any) => {
    const api = createV2Api(context)
    subagentToasts(api)
    const offSidebar = context.ui.slot({
      append: "sidebar.content",
      render: (input: { sessionID: string }) => {
        if (!input?.sessionID) return null as any
        return <Overview api={api} id={input.sessionID} />
      },
    })
    const offFooter = context.ui.slot({
      append: "prompt.footer.status",
      render: (input: FooterInput) => {
        if (!input?.sessionID) return null as any
        return <ResponsiveDock api={api} id={input.sessionID} sidebarVisible={false} compact />
      },
    })
    return () => {
      offSidebar()
      offFooter()
      api.dispose()
    }
  },
}

export default plugin
