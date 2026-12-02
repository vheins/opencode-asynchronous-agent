import type { TuiPluginApi } from "@opencode-ai/plugin/tui"
import type { ToolPart } from "@opencode-ai/sdk/v2"

export function activityDetail(tool: ToolPart) {
  const input = tool.state.input
  const clean = (value: unknown) => typeof value === "string"
    ? value.split("").map((char) => char.charCodeAt(0) < 32 || (char.charCodeAt(0) >= 127 && char.charCodeAt(0) <= 159) ? " " : char).join("").replace(/(?:Bearer\s+\S+|(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+)/gi, "[redacted]").replace(/\s+/g, " ").trim().slice(0, 120)
    : ""
  const labels: Record<string, string> = { read: "Reading file", edit: "Editing file", write: "Writing file", glob: "Finding files", grep: "Searching code", search: "Searching information", bash: "Running command", task: "Delegating agent", subagent: "Delegating agent" }
  const action = labels[tool.tool] ?? clean(tool.tool)
  const target = clean(input.description) || clean(input.filePath ?? input.file_path ?? input.path) || clean(input.title)
  const status = { pending: "Queued", running: "Running", completed: "Done", error: "Failed" }[tool.state.status]
  const background = tool.state.status === "completed" && tool.state.metadata.background === true
  const duration = tool.state.status === "completed" || tool.state.status === "error"
    ? ` · ${Math.max(0, (tool.state.time.end - tool.state.time.start) / 1000).toFixed(1)}s` : ""
  const result = tool.state.status === "error" ? "Check the failure details in the conversation."
    : background ? "Launched; child status is tracked separately."
    : tool.state.status === "completed" ? `Tool finished${duration}.` : ""
  return { action, target, status: background ? "Launched" : status, result }
}

/** V2-only store capability: enumerate child sessions without a launcher tool part. */
type ChildSessionSource = {
  children?: (sessionID: string) => Array<{ id: string; agent?: string; title?: string; status?: "running" | "idle" }>
}

export function sessionMetrics(api: TuiPluginApi, id: string) {
  const messages = api.state.session.messages(id)
  const latest = [...messages].reverse().find((message) => message.role === "assistant")
  const model = latest?.role === "assistant" ? latest.modelID : undefined
  const provider = latest?.role === "assistant" ? latest.providerID : undefined
  // V2 assistant messages may omit `tokens` entirely, so every dereference is
  // guarded: an absent or partial report yields no usage (undefined), never a
  // throw and never a fabricated zero.
  const usage = (message: typeof messages[number]) => {
    if (message.role !== "assistant") return undefined
    const tokens = message.tokens
    if (!tokens) return undefined
    const cache = tokens.cache
    const values = [tokens.input, tokens.output, tokens.reasoning, cache?.read, cache?.write]
    return values.some((value) => Number.isFinite(value) && (value as number) > 0) ? values : undefined
  }
  const reported = [...messages].reverse().find((message) => message.role === "assistant" && message.modelID === model && message.providerID === provider && usage(message) !== undefined)
  const values = reported ? usage(reported) : undefined
  const used = values ? values.reduce((sum, value) => sum + (Number.isFinite(value) && (value as number) > 0 ? (value as number) : 0), 0) : undefined
  const limit = api.state.provider.find((item) => item.id === provider)?.models[model ?? ""]?.limit.context
  return {
    model: model ?? "Waiting for response",
    provider: provider ?? "No usage yet",
    agent: latest?.role === "assistant" ? latest.agent : undefined,
    count: messages.length,
    used,
    percent: used !== undefined && limit && limit > 0 ? Math.round(used / limit * 100) : undefined,
    cost: messages.reduce((total, message) => total + (message.role === "assistant" ? message.cost : 0), 0),
  }
}

export function sidebarActivity(api: TuiPluginApi, id: string) {
  const tools = api.state.session.messages(id).flatMap((message) =>
    api.state.part(message.id).filter((part) => part.type === "tool")
  )
  const servers = [...api.state.mcp()].sort((a, b) => b.name.length - a.name.length)
  const active = tools.filter((tool) => tool.state.status === "running" || tool.state.status === "pending")
  const mcpName = (name: string) => servers.find((server) => {
    const key = server.name.replace(/[^a-zA-Z0-9_-]/g, "_")
    return [server.name, key].some((prefix) => name.startsWith(`${prefix}_`) || name.startsWith(`${prefix}-`))
  })?.name
  const mcp = servers.flatMap((server) => {
    const calls = active.filter((tool) => mcpName(tool.tool) === server.name)
    return calls.length ? [{ name: server.name, calls }] : []
  })
  const agents = tools.filter((tool) => tool.tool === "task" || tool.tool === "subagent").flatMap((tool) => {
    const metadata = tool.state.status === "pending" ? undefined : tool.state.metadata
    const child = typeof metadata?.sessionId === "string" ? metadata.sessionId : undefined
    const status = child ? api.state.session.status(child) : undefined
    const waiting = child ? api.state.session.permission(child).length + api.state.session.question(child).length : 0
    const launching = tool.state.status === "running" || tool.state.status === "pending"
    // `session.status()` only carries `busy`/`retry`/`idle`; a finished child is
    // removed from that map. Absence is therefore ambiguous: the child may have
    // finished its turn, OR the liveness registry has not observed it yet. It is
    // never reported as `done` on absence alone — that would show a live,
    // unobserved child as finished. Only an explicit `idle` (or a completed
    // non-background tool with no child at all) counts as done.
    const running = waiting > 0 || status?.type === "busy" || status?.type === "retry" || launching
    const label = waiting
      ? "Waiting for answer"
      : status?.type === "retry"
        ? "Retrying"
        : status?.type === "busy"
          ? "Working"
          : launching
            ? "Working"
            : status?.type === "idle"
              ? "Done"
              : child
                ? "Unknown"
                : "Done"
    const state: "running" | "done" | "unknown" = running
      ? "running"
      : status?.type === "idle" || !child
        ? "done"
        : "unknown"
    // The child's own todo list is the most reliable progress signal: it is
    // reactive in the host sync store (keyed by session), so the sidebar can show
    // `completed/total` without fetching the child transcript.
    const childTodos = child ? api.state.session.todo(child) : []
    const progress = {
      completed: childTodos.filter((todo) => todo.status === "completed").length,
      inProgress: childTodos.filter((todo) => todo.status === "in_progress").length,
      total: childTodos.length,
    }
    return [{
      key: child ?? tool.callID,
      id: child ?? tool.callID,
      name: typeof tool.state.input.subagent_type === "string" ? tool.state.input.subagent_type : "subagent",
      label,
      status: state,
      active: running,
      progress,
      target: activityDetail(tool).target,
    }]
  }).filter((agent, index, list) => list.findIndex((item) => item.key === agent.key) === index)
  // Live children reported by the store itself (V2 only): a running child may
  // have no launcher tool part in this transcript (resumed or interrupted
  // runs), so the `parentID` tree is the fallback enumeration. The capability
  // is optional; V1 providers simply do not implement it.
  const liveChildren = (api.state.session as TuiPluginApi["state"]["session"] & ChildSessionSource).children?.(id) ?? []
  for (const child of liveChildren) {
    if (child.status !== "running") continue
    if (agents.some((agent) => agent.key === child.id)) continue
    agents.push({
      key: child.id,
      id: child.id,
      name: child.agent ?? "subagent",
      label: "Working",
      status: "running",
      active: true,
      progress: { completed: 0, inProgress: 0, total: 0 },
      target: child.title ?? "",
    })
  }
  // Running agents take priority in the sidebar: keep them above finished
  // ones, preserving the original order within each group.
  agents.sort((a, b) => Number(b.active) - Number(a.active))
  const todos = api.state.session.todo(id)
  return {
    mcp,
    latest: tools.at(-1),
    current: active.at(-1),
    agents,
    tools: active.filter((tool) => !mcpName(tool.tool) && tool.tool !== "task" && tool.tool !== "subagent"),
    todos: todos.filter((todo) => todo.status === "in_progress" || todo.status === "pending")
      .sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress")),
    completed: todos.filter((todo) => todo.status === "completed").length,
    total: todos.length,
    attention: api.state.session.permission(id).length + api.state.session.question(id).length,
    status: api.state.session.status(id),
  }
}

/** Eighth-block ramp for the fractional boundary cell (index = eighths filled). */
const eighthBlocks = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉", "█"]

/**
 * Renders a block progress bar of `width` cells filled by `fraction` (0..1),
 * clamped so an empty list yields a fully empty bar and overflow a full one.
 *
 * The fill boundary always reflects `fraction` (completed/total); `frame` adds
 * a brighter window that sweeps across the filled region so a live bar reads as
 * loading without changing the level it reports. Whole filled cells use the
 * medium shade, the sweeping window the full block, and the fractional boundary
 * cell an eighth-block glyph for sub-cell resolution.
 *
 * When nothing is filled yet the bar shimmers: a subtle pulse crosses the empty
 * track so a started-but-empty bar reads as "no progress yet". At `frame` 0 the
 * pulse is off-screen, so a resting bar renders as a plain empty track.
 *
 * @param {number} fraction
 * @param {number} width
 * @param {number} [frame]
 * @returns {string}
 */
export function renderBar(fraction: number, width: number, frame = 0): string {
  const cells = Math.max(1, Math.floor(width))
  const ratio = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
  const exact = ratio * cells
  let filled = Math.floor(exact)
  let boundary = Math.round((exact - filled) * 8)
  if (boundary === 8) { filled += 1; boundary = 0 }
  const window = Math.max(1, Math.round(cells / 4))
  const safeFrame = Number.isFinite(frame) ? Math.floor(frame) : 0
  if (filled <= 0 && boundary === 0) {
    const span = cells + window
    const head = (((safeFrame % span) + span) % span) - window
    let shimmer = ""
    for (let index = 0; index < cells; index++) {
      shimmer += index >= head && index < head + window ? "▒" : "░"
    }
    return shimmer
  }
  const span = Math.max(1, filled + window - 1)
  const head = ((safeFrame % span) + span) % span - window + 1
  let bar = ""
  for (let index = 0; index < cells; index++) {
    if (index < filled) bar += index >= head && index < head + window ? "█" : "▓"
    else if (index === filled && boundary > 0) bar += eighthBlocks[boundary]
    else bar += "░"
  }
  return bar
}

/**
 * Formats a progress label as `completed/total · NN%`, or an em dash when there
 * is nothing to report (`total` is zero), so a hidden/empty bar never shows
 * a misleading `0/0 · 0%`.
 *
 * @param {number} completed
 * @param {number} total
 * @returns {string}
 */
export function progressLabel(completed: number, total: number): string {
  if (total <= 0) return "—"
  return `${completed}/${total} · ${Math.round((completed / total) * 100)}%`
}

/** Coarse progress level used to ramp the bar color: low -> mid -> done. */
export type ProgressLevel = "low" | "mid" | "done"

/**
 * Classifies progress into the color ramp: `low` before half done, `mid` from
 * half up to (but not including) complete, and `done` at 100%. An empty list
 * (`total <= 0`) reads as `low`.
 *
 * @param {number} completed
 * @param {number} total
 * @returns {ProgressLevel}
 */
export function progressLevel(completed: number, total: number): ProgressLevel {
  if (total <= 0) return "low"
  if (completed >= total) return "done"
  return completed / total >= 0.5 ? "mid" : "low"
}

/**
 * Main-agent todo progress: completed out of the session's own todo list.
 *
 * @param {ReadonlyArray<{ status: string }>} todos
 * @returns {{ completed: number, total: number, fraction: number }}
 */
export function mainTodoProgress(todos: ReadonlyArray<{ status: string }>) {
  const total = todos.length
  const completed = todos.filter((todo) => todo.status === "completed").length
  return { completed, total, fraction: total > 0 ? completed / total : 0 }
}

/**
 * Cumulative subagent todo progress across the children that are still active
 * (running or waiting): completed over the sum of their todos, so the bar
 * reports the same completed/total shape as the main agent. Finished children
 * are excluded so a completed subagent stops inflating the total. `unknown`
 * children are kept in the sum: they are not proven finished, so dropping their
 * pending work would make the bar read as more complete than it is. `running` is
 * retained for callers that want the in-progress count.
 *
 * Callers that pass no `status` keep the legacy `active === false` exclusion.
 *
 * @param {ReadonlyArray<{ status?: string, active?: boolean, progress?: { completed: number, inProgress: number, total: number } }>} agents
 * @returns {{ running: number, completed: number, total: number, fraction: number }}
 */
export function subagentTodoProgress(agents: ReadonlyArray<{ status?: string, active?: boolean, progress?: { completed: number, inProgress: number, total: number } }>) {
  let running = 0
  let completed = 0
  let total = 0
  for (const agent of agents) {
    if (agent.status === "done") continue
    if (agent.status === undefined && agent.active === false) continue
    running += agent.progress?.inProgress ?? 0
    completed += agent.progress?.completed ?? 0
    total += agent.progress?.total ?? 0
  }
  return { running, completed, total, fraction: total > 0 ? completed / total : 0 }
}

/**
 * Per-status counts over agent rows. A row without a reported status is counted
 * as `unknown`, never `done`, so an unobserved child cannot inflate the done
 * total. `running + done + error + unknown === total`.
 *
 * @param {ReadonlyArray<{ status?: string }>} rows
 * @returns {{ running: number, done: number, error: number, unknown: number, total: number }}
 */
export function agentStatusCounts(rows: ReadonlyArray<{ status?: string }>) {
  const count = (status: string) => rows.filter((row) => (row.status ?? "unknown") === status).length
  return {
    running: count("running"),
    done: count("done"),
    error: count("error"),
    unknown: count("unknown"),
    total: rows.length,
  }
}
