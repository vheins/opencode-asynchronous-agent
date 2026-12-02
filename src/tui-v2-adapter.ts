/**
 * V2 → V1 TUI API adapter.
 *
 * The sidebar/status components in `tui.tsx` were written against the V1 TUI
 * plugin API (`api.state.*`, `api.ui.toast`, `api.event.on`, ...). OpenCode V2
 * exposes a different surface (`context.data.*`, `context.ui.*`, `context.slot`).
 * This module presents the V1 shape on top of a V2 `Context` so the same
 * components render on both hosts without a parallel rewrite.
 *
 * Only the fields the components actually read are implemented. Anything the V2
 * host does not expose (session todos, per-session diffs, the plugin registry)
 * degrades to an empty value, which the components already treat as "nothing to
 * show".
 */
import type { JSX } from "solid-js"

/* eslint-disable @typescript-eslint/no-explicit-any */

const EMPTY: any[] = []

/**
 * Flatten V2's nested theme palette into the V1 flat `TuiThemeCurrent` shape.
 *
 * V2 `context.theme` is a palette (`text.base`, `text.muted`,
 * `text.action.primary.selected`, `text.feedback.error.base`,
 * `background.raised.base`, `hue.accent.500`, ...). The shared components read
 * the V1 flat tokens (`text`, `textMuted`, `primary`, `accent`, `error`,
 * `warning`, `success`, `backgroundPanel`, `backgroundElement`). Reading those
 * straight off the V2 object yields `undefined`, which opentui's `fg` colour
 * parser rejects (it dereferences `.length`), crashing the slot.
 *
 * Every field resolves to a real RGBA (V2 leaves are opentui RGBA objects, which
 * `fg` accepts). A missing path falls back to the base text colour so no caller
 * can ever receive `undefined`.
 *
 * @param theme The V2 `context.theme` palette.
 * @returns A flat object structurally compatible with `TuiThemeCurrent`.
 */
function flattenTheme(theme: any): any {
  const base = theme?.text?.base
  const pick = (...values: any[]) => values.find((value) => value != null) ?? base
  return {
    primary: pick(theme?.text?.action?.primary?.selected, theme?.text?.action?.primary?.base, theme?.text?.feedback?.info?.base),
    secondary: pick(theme?.text?.action?.secondary?.base, theme?.text?.muted),
    accent: pick(theme?.text?.feedback?.info?.base, theme?.hue?.accent?.["500"], theme?.text?.action?.primary?.selected),
    error: pick(theme?.text?.feedback?.error?.base),
    warning: pick(theme?.text?.feedback?.warning?.base),
    success: pick(theme?.text?.feedback?.success?.base),
    info: pick(theme?.text?.feedback?.info?.base),
    text: pick(theme?.text?.base),
    textMuted: pick(theme?.text?.muted, theme?.text?.faint),
    selectedListItemText: pick(theme?.text?.selection, theme?.text?.base),
    background: pick(theme?.background?.base),
    backgroundPanel: pick(theme?.background?.raised?.base, theme?.background?.base),
    backgroundElement: pick(theme?.background?.raised?.high, theme?.background?.raised?.base, theme?.background?.base),
    backgroundMenu: pick(theme?.background?.raised?.max, theme?.background?.raised?.high, theme?.background?.base),
    border: pick(theme?.border?.base),
    borderActive: pick(theme?.border?.base),
    borderSubtle: pick(theme?.border?.base),
  }
}

/** V1 tool-part state from a V2 assistant message's inline tool content. */
function adaptTool(content: any) {
  const raw = content?.state ?? {}
  const status = raw.status === "streaming" ? "pending" : raw.status ?? "pending"
  const input = raw.input && typeof raw.input === "object" ? raw.input : {}
  const time = content?.time ?? {}
  return {
    type: "tool" as const,
    tool: String(content?.name ?? ""),
    callID: String(content?.id ?? ""),
    state: {
      status,
      input,
      metadata: raw.metadata ?? {},
      content: raw.content,
      error: raw.error,
      time: {
        start: Number.isFinite(time.created) ? time.created : Date.now(),
        end: Number.isFinite(time.completed)
          ? time.completed
          : status === "completed" || status === "error"
            ? Number.isFinite(time.ran)
              ? time.ran
              : Date.now()
            : undefined,
      },
    },
  }
}

/** Split a V2 message into a V1-shaped message plus its V1-shaped parts. */
function adaptMessage(message: any) {
  const type = message?.type
  if (type === "assistant") {
    const model = message.model ?? {}
    const content: any[] = Array.isArray(message.content) ? message.content : []
    return {
      info: {
        id: String(message.id ?? ""),
        role: "assistant" as const,
        modelID: model.id,
        providerID: model.providerID,
        tokens: message.tokens,
        cost: typeof message.cost === "number" ? message.cost : 0,
        agent: typeof message.agent === "string" ? message.agent : undefined,
      },
      parts: content.filter((part: any) => part?.type === "tool").map(adaptTool),
    }
  }
  const role = type === "user" ? "user" : type ?? "system"
  return { info: { id: String(message?.id ?? ""), role, content: message?.text }, parts: [] as any[] }
}

/**
 * Build a V1-shaped `TuiPluginApi` from a V2 TUI `Context`.
 *
 * @param context The V2 TUI plugin context supplied to `setup`.
 * @returns An object structurally compatible with the V1 `TuiPluginApi`, plus a
 *   `dispose()` that runs every `lifecycle.onDispose` callback.
 */
export function createV2Api(context: any) {
  const data = context.data
  const models: any[] = data.location.model.list() ?? []
  const providers = new Map<string, { id: string; models: Record<string, any> }>()
  for (const model of models) {
    const id = String(model?.providerID ?? "")
    if (!id) continue
    if (!providers.has(id)) providers.set(id, { id, models: {} })
    providers.get(id)!.models[String(model.modelID ?? model.id ?? "")] = model
  }

  const mcpServers: any[] = data.location.mcp.server.list() ?? []
  const mcp = mcpServers.map((server: any) => ({
    name: String(server?.name ?? ""),
    status: typeof server?.status === "string" ? server.status : server?.status?.type,
  }))

  const partsByMessage = new Map<string, any[]>()
  const toV1Messages = (sessionID: string) => {
    const list: any[] = data.session.message.list(sessionID) ?? []
    return list.map((message: any) => {
      const adapted = adaptMessage(message)
      partsByMessage.set(adapted.info.id, adapted.parts)
      return adapted.info
    })
  }

  const kv = new Map<string, any>()
  const disposers: Array<() => void> = []
  const directory =
    context.location?.directory ?? data.location.default()?.directory ?? process.cwd()

  const api: any = {
    theme: {
      get current() {
        return flattenTheme(context.theme)
      },
    },
    kv: {
      get: <T>(key: string, fallback?: T): T => (kv.has(key) ? kv.get(key) : (fallback as T)),
      set: (key: string, value: any) => {
        kv.set(key, value)
      },
    },
    plugins: { list: () => EMPTY },
    lifecycle: {
      onDispose: (fn: () => void) => {
        disposers.push(fn)
      },
    },
    event: {
      on: (type: string, handler: (event: any) => void) => {
        try {
          return context.data.on(type, (event: any) => {
            const part = event?.properties?.part ?? event?.part
            if (part) handler({ properties: { part: adaptPartEvent(part) } })
            else handler(event)
          })
        } catch {
          return () => {}
        }
      },
    },
    ui: {
      toast: (options: any) => {
        try {
          context.ui.toast.show(options)
        } catch {
          /* best effort */
        }
      },
      dialog: {
        replace: (render: () => JSX.Element) => {
          try {
            context.ui.dialog.show(render)
          } catch {
            /* best effort */
          }
        },
        clear: () => {
          try {
            context.ui.dialog.clear()
          } catch {
            /* best effort */
          }
        },
      },
      Dialog: (props: any) => props.children,
    },
    command: {
      register: (factory: () => any[]) => {
        try {
          context.keymap.layer(() => {
            const commands = factory()
            return {
              commands: commands.map((command: any) => ({
                id: command.value,
                title: command.title,
                group: command.category,
                slash: command.slash,
                run: () => command.onSelect?.({ clear: () => context.ui.dialog.clear() }),
              })),
            }
          })
        } catch {
          /* best effort */
        }
        return () => {}
      },
    },
    slots: { register: () => () => {} },
    route: {
      current: () => {
        const route = context.ui.router.current()
        return {
          name: route?.type ?? "home",
          params: route?.type === "session" ? { sessionID: route.sessionID } : {},
        }
      },
      navigate: (name: string, params: any) => {
        if (name === "session" && params?.sessionID) {
          context.ui.router.navigate({ type: "session", sessionID: params.sessionID })
        }
      },
    },
    state: {
      path: { directory },
      mcp: () => mcp,
      provider: Array.from(providers.values()),
      // V1 keeps tool parts at the top level (`api.state.part(id)`), not under
      // `session`; `messages()` populates the per-message cache this reads.
      part: (messageID: string) => partsByMessage.get(messageID) ?? [],
      get session() {
        return {
          messages: toV1Messages,
          get: (sessionID: string) => data.session.get(sessionID),
          status: (sessionID: string) => {
            const status = data.session.status(sessionID)
            return { type: status === "running" ? "busy" : "idle" }
          },
          permission: (sessionID: string) => data.session.permission.list(sessionID) ?? [],
          question: (sessionID: string) => data.session.form.list(sessionID) ?? [],
          todo: (_sessionID: string) => EMPTY,
          diff: (_sessionID: string) => EMPTY,
        }
      },
      get vcs() {
        try {
          const info = data.location.vcs.info()
          if (!info) return undefined
          // V2 `branch` is `{ current, default }`; V1 components expect a string.
          const branch = info.branch
          return {
            ...info,
            branch:
              typeof branch === "string"
                ? branch
                : typeof branch === "object" && branch
                  ? (branch.current ?? branch.default)
                  : undefined,
          }
        } catch {
          return undefined
        }
      },
    },
    client: {
      session: {
        get: (params: any) => Promise.resolve({ data: data.session.get(params.sessionID) }),
        messages: (params: any) => {
          const list: any[] = data.session.message.list(params.sessionID) ?? []
          const entries = list.map((message: any) => adaptMessage(message))
          return Promise.resolve({ data: entries.slice(-(params.limit ?? entries.length)) })
        },
        todo: () => Promise.resolve({ data: EMPTY }),
      },
    },
    dispose: () => {
      for (const fn of disposers.splice(0)) {
        try {
          fn()
        } catch {
          /* best effort */
        }
      }
    },
  }
  return api
}

/** Normalize a V2 `message.part.updated` payload into a V1 tool part, if it is one. */
function adaptPartEvent(part: any) {
  if (part?.type === "tool" || part?.name) return adaptTool(part)
  return part
}
