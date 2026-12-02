import solid from "@opentui/solid/bun-plugin"

/** Plugin's own version, inlined into the TUI bundle via `define`. */
const pkg = (await Bun.file(new URL("./package.json", import.meta.url)).json()) as { version: string }

const result = await Bun.build({
  entrypoints: ["./src/tui-entry.ts"],
  outdir: "./dist",
  target: "bun",
  format: "esm",
  packages: "external",
  define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  plugins: [solid],
})
if (!result.success) throw new AggregateError(result.logs, "TUI build failed")
// Keep the published entry name stable (`dist/tui.js`); the combined bundle
// exposes both V1 (`tui`) and V2 (`setup`) host shapes.
await Bun.write("./dist/tui.js", Bun.file("./dist/tui-entry.js"))
await Bun.file("./dist/tui-entry.js").delete()
console.log("Built opencode-asynchronous-agent TUI")
