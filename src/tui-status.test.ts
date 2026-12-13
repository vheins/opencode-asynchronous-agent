import { expect, test } from "bun:test"
import { buildStatusSegments, mcpPluginLabel, resolveAgentName, type StatusCounts } from "./tui"

const idleCounts: StatusCounts = { running: 0, done: 0, error: 0, unknown: 0, total: 0 }

test("idle: zero counters collapse to a compact idle label with no zero-value segments", () => {
  const text = buildStatusSegments({ counts: idleCounts, dbSize: "12.0 MB" })
    .map((segment) => segment.text)
    .join("")
  expect(text).toContain("Asynchronous Agent")
  expect(text).toContain("idle")
  expect(text).not.toContain("0 run")
  expect(text).not.toContain("0 done")
  expect(text).not.toContain("0 err")
  expect(text).not.toContain("Σ 0")
})

test("active: only the non-zero counters appear", () => {
  const counts: StatusCounts = { running: 2, done: 0, error: 1, unknown: 0, total: 3 }
  const text = buildStatusSegments({ counts, dbSize: "48.0 MB" })
    .map((segment) => segment.text)
    .join("")
  expect(text).toContain("● 2 run")
  expect(text).toContain("✕ 1 err")
  expect(text).toContain("Σ 3")
  expect(text).not.toContain("0 done")
  expect(text).not.toContain("unknown")
  expect(text).not.toContain("idle")
})

test("db size is always-on regardless of value", () => {
  for (const dbSize of ["0 B", "512.0 MB", "2.1 GB"]) {
    const text = buildStatusSegments({ counts: idleCounts, dbSize })
      .map((segment) => segment.text)
      .join("")
    expect(text).toContain(`DB ${dbSize}`)
  }
})

test("mcp/plugin label is hidden at 0/0 and rendered when signal exists", () => {
  const hidden = buildStatusSegments({ counts: idleCounts, dbSize: "1.0 MB", mcpLabel: undefined })
    .map((segment) => segment.text)
    .join("")
  expect(hidden).not.toContain("MCP")
  const shown = buildStatusSegments({ counts: idleCounts, dbSize: "1.0 MB", mcpLabel: "5/6 MCP | 1/1 plugin" })
    .map((segment) => segment.text)
    .join("")
  expect(shown).toContain("5/6 MCP")
})

test("mcpPluginLabel returns undefined only when there is no server and no plugin", () => {
  const api = (mcp: unknown[], plugins: unknown[]) => ({ state: { mcp: () => mcp }, plugins: { list: () => plugins } }) as unknown as Parameters<typeof mcpPluginLabel>[0]
  expect(mcpPluginLabel(api([], []))).toBeUndefined()
  expect(mcpPluginLabel(api([{ status: "connected" }], []))).toBe("1/1 MCP | 0/0 plugin")
  expect(mcpPluginLabel(api([], [{ source: "npm", active: true }]))).toBe("0/0 MCP | 1/1 plugin")
})

type AgentSession = {
  get: (id: string) => { agent?: string } | undefined
  messages: (id: string) => Array<{ role: string; agent?: string }>
}

function agentApi(session: AgentSession): Parameters<typeof resolveAgentName>[0] {
  return { state: { session } } as unknown as Parameters<typeof resolveAgentName>[0]
}

test("resolveAgentName renders the real owner name for a child whose row name is generic", () => {
  const api = agentApi({ get: () => ({ agent: "explore" }), messages: () => [] })
  expect(resolveAgentName(api, { id: "ses_child", name: "subagent" })).toBe("explore")
})

test("resolveAgentName keeps a concrete row name as-is", () => {
  const api = agentApi({ get: () => ({ agent: "backend" }), messages: () => [] })
  expect(resolveAgentName(api, { id: "ses_child", name: "frontend" })).toBe("frontend")
})

test("resolveAgentName falls back to the latest assistant message agent", () => {
  const api = agentApi({ get: () => undefined, messages: () => [{ role: "user" }, { role: "assistant", agent: "backend" }] })
  expect(resolveAgentName(api, { id: "ses_child", name: "subagent" })).toBe("backend")
})

test("resolveAgentName falls back to 'subagent' only when no source names the agent", () => {
  const api = agentApi({ get: () => undefined, messages: () => [{ role: "user" }] })
  expect(resolveAgentName(api, { id: "tool_call", name: "subagent" })).toBe("subagent")
})
