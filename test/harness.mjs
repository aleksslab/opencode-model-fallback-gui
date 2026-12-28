import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const source = fs.readFileSync(path.join(root, "gui", "init.js"), "utf8")
export const en = JSON.parse(fs.readFileSync(path.join(root, "gui", "locales", "en.json"), "utf8"))
export const ru = JSON.parse(fs.readFileSync(path.join(root, "gui", "locales", "ru.json"), "utf8"))
export const manifest = fs.readFileSync(path.join(root, "gui", "plugin.toml"), "utf8")
export const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))

export function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

export function makeSignal() {
  const handlers = new Set()
  let version = 0
  return {
    Connect(fn) {
      handlers.add(fn)
      const connection = {
        Connected: true,
        Disconnect() {
          if (!connection.Connected) return
          connection.Connected = false
          handlers.delete(fn)
        },
      }
      return connection
    },
    Once(fn) {
      let connection
      connection = this.Connect((...args) => {
        connection.Disconnect()
        fn(...args)
      })
      return connection
    },
    Wait() {
      return new Promise((resolve) => {
        this.Once((...args) => resolve(args.length === 0 ? undefined : args.length === 1 ? args[0] : args))
      })
    },
    Fire(...args) {
      version++
      for (const fn of [...handlers]) fn(...args)
    },
    Version() {
      return version
    },
  }
}

function createEditor(initial = "") {
  let text = String(initial)
  let version = 0
  let focused = false
  const Changed = makeSignal()
  const Submitted = makeSignal()
  const FocusChanged = makeSignal()
  const write = (next, focusChange) => {
    text = String(next)
    version++
    Changed.Fire(text)
    if (focusChange) FocusChanged.Fire(focused)
  }
  return {
    Text: () => text,
    SetText(next) {
      if (String(next) === text) return
      write(next, false)
    },
    Version: () => version,
    Focus() {
      if (focused) return
      focused = true
      version++
      FocusChanged.Fire(true)
    },
    Blur() {
      if (!focused) return
      focused = false
      version++
      FocusChanged.Fire(false)
    },
    Focused: () => focused,
    Changed,
    Submitted,
    FocusChanged,
    /** Test helper: simulates a completed edit (the field is not left focused). */
    type(next) {
      write(next, false)
    },
  }
}

function mergeProps(args) {
  const out = {}
  for (const arg of args) {
    if (arg && typeof arg === "object" && !Array.isArray(arg) && typeof arg.kind !== "string") {
      Object.assign(out, arg)
    }
  }
  return out
}

function createUi() {
  const node = (kind, props, extra = {}) => {
    const result = { kind, props: props || {}, ...extra }
    if (result.props.key !== undefined) result.key = result.props.key
    return result
  }
  const ui = {}
  for (const name of ["box", "row", "col", "frame"]) {
    ui[name] = (...args) =>
      node(name, mergeProps(args), {
        children: args.filter(Array.isArray).flat(Infinity).filter((child) => child != null),
      })
  }
  ui.text = (content, ...rest) => node("text", mergeProps(rest), { content })
  ui.icon = (icon, ...rest) => node("icon", mergeProps(rest), { icon })
  ui.spacer = (...args) => node("spacer", mergeProps(args))
  ui.divider = (...args) => node("divider", mergeProps(args))
  for (const name of ["button", "iconButton", "switch", "checkbox", "radio", "field", "select", "badge"]) {
    ui[name] = (...args) => node(name, mergeProps(args))
  }
  ui.settingsRow = (meta, control) => node("settingsRow", meta, { meta, control })
  ui.settingsList = (meta, rows) => node("settingsList", meta, { meta, rows: Array.isArray(rows) ? rows : [] })
  ui.tooltip = (props, children) =>
    node("tooltip", props, {
      children: Array.isArray(children) ? children.flat(Infinity).filter((c) => c != null) : children,
    })
  ui.rich = (...args) => node("rich", mergeProps(args))
  return new Proxy(ui, {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (typeof prop !== "string") return undefined
      return (...args) => node(prop, mergeProps(args), { args })
    },
  })
}

export function walk(value, visit, seen = new Set()) {
  if (!value || typeof value !== "object") return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit, seen)
    return
  }
  if (typeof value.kind === "string") visit(value)
  for (const key of Object.keys(value)) {
    if (key === "editor" || key === "props") continue
    walk(value[key], visit, seen)
  }
}

export function findAll(tree, predicate) {
  const out = []
  walk(tree, (node) => {
    if (predicate(node)) out.push(node)
  })
  return out
}

export function findByKey(tree, key) {
  return findAll(tree, (node) => node.key === key || (node.props && node.props.key === key))[0]
}

export function textOf(tree) {
  const parts = []
  walk(tree, (node) => {
    if (node.kind === "text" && typeof node.content === "string") parts.push(node.content)
  })
  return parts.join("\n")
}

function formatDate(at, style) {
  const date = new Date(at)
  const time = date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
  if (style === "time") return time
  return `${date.toLocaleDateString("en-US")} ${time}`
}

export function createHarness(options = {}) {
  const state = {
    locale: options.locale || "en",
    routedId: "ses_test",
    composerModel: { providerId: "opencode", modelId: "opencode-default" },
    composerActive: true,
    sessions: new Map(),
    catalog: [],
    confirmAnswer: true,
    selectAnswer: null,
    layoutThrows: false,
    modelSwitchFails: false,
  }

  const registered = []
  const missingKeys = new Set()
  const setModelCalls = []
  const serverSwitches = []
  const promptCalls = []
  const toasts = []
  const confirmCalls = []
  const alerts = []
  const selectCalls = []
  const layoutCalls = []
  const signals = new Map()
  const services = {}

  state.sessions.set("ses_test", { id: "ses_test", serverId: "sidecar", directory: "C:/work" })

  const ensureSession = (id, extra = {}) => {
    if (!state.sessions.has(id)) {
      state.sessions.set(id, { id, serverId: "sidecar", directory: "C:/work", ...extra })
    }
    return state.sessions.get(id)
  }

  /* ------------------------------- services ------------------------------- */

  const I18n = {
    T(key, params) {
      const catalog = state.locale === "ru" ? ru : en
      const fallback = en[key]
      let text = catalog[key] !== undefined ? catalog[key] : fallback
      if (text === undefined) {
        missingKeys.add(key)
        return key
      }
      if (!params) return text
      return text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ""))
    },
    Locale: () => ({ id: state.locale, tag: state.locale === "ru" ? "ru-RU" : "en-US", name: state.locale }),
    Date(at, style) {
      return formatDate(at, style)
    },
    Number: (value) => String(value),
  }

  const storeChanged = makeSignal()
  let storeValue = undefined
  let storeVersion = 0
  if (options.config) storeValue = clone(options.config)

  const Store = {
    Value(name, defaultValue) {
      if (name !== "config") {
        return { Get: () => defaultValue, Set() {}, Version: () => 0, Changed: makeSignal() }
      }
      if (storeValue === undefined) storeValue = clone(defaultValue)
      return {
        Get: () => storeValue,
        Set(next) {
          storeValue = clone(next)
          storeVersion++
          storeChanged.Fire(storeValue)
        },
        Version: () => storeVersion,
        Changed: storeChanged,
      }
    },
  }

  const Sessions = {
    Routed: () => state.sessions.get(state.routedId) || null,
    Get: (id) => state.sessions.get(id) || null,
    List: (opts = {}) => {
      const all = [...state.sessions.values()]
      if (!opts.server || opts.server === "*") return all
      return all.filter((session) => session.serverId === opts.server)
    },
    Changed: makeSignal(),
    RoutedChanged: makeSignal(),
  }

  const catalogEntry = (entry) => ({
    providerId: entry.providerId,
    modelId: entry.modelId,
    name: entry.name || entry.modelId,
    providerName: entry.providerId,
    free: entry.free === true,
    paid: entry.paid === true,
  })

  const Models = {
    List: () => state.catalog.map(catalogEntry),
    Get: (providerId, modelId) => {
      const entry = state.catalog.find(
        (item) =>
          item.providerId.toLowerCase() === String(providerId).toLowerCase() &&
          item.modelId.toLowerCase() === String(modelId).toLowerCase(),
      )
      if (!entry) return null
      return { providerName: entry.providerId, modelName: entry.name || entry.modelId, paid: entry.paid === true }
    },
    Changed: makeSignal(),
  }

  const Composer = {
    Active: () => state.composerActive,
    Directory: () => "C:/work",
    Model: () => (state.composerModel ? { ...state.composerModel } : null),
    SetModel(providerId, modelId, variant) {
      setModelCalls.push(`${providerId}/${modelId}`)
      state.composerModel = { providerId, modelId, ...(variant ? { variant } : {}) }
    },
  }

  let confirmFn = async (opts) => {
    confirmCalls.push(opts)
    const answer = state.confirmAnswer
    return typeof answer === "function" ? answer(opts) : answer
  }
  const Dialog = {
    ConfirmAsync: confirmFn,
    async AlertAsync(opts) {
      alerts.push(opts)
    },
    async SelectAsync(opts) {
      selectCalls.push(opts)
      const answer = state.selectAnswer
      return typeof answer === "function" ? answer(opts) : answer
    },
  }

  const Server = {
    OnEvent(type) {
      if (!signals.has(type)) signals.set(type, makeSignal())
      return signals.get(type)
    },
    EncodeUri: (text) => encodeURIComponent(String(text)),
    async RequestAsync(method, requestPath, body, requestOptions = {}) {
      const match = /^\/api\/session\/([^/]+)\/(model|interrupt|prompt)$/.exec(requestPath)
      if (!match) return { ok: false, status: 404, text: "not found" }
      const sessionID = decodeURIComponent(match[1])
      const action = match[2]
      if (action === "model") {
        if (state.modelSwitchFails) return { ok: false, status: 500, text: "switch failed" }
        const model = body && body.model
        serverSwitches.push(`${sessionID} ${model.providerID}/${model.id}`)
        return { ok: true, status: 204, text: "" }
      }
      if (action === "interrupt") {
        state.interruptCalls = (state.interruptCalls || 0) + 1
        return { ok: true, status: 200, json: { interrupted: true }, text: "" }
      }
      promptCalls.push({ sessionID, text: body && body.text, options: requestOptions })
      return { ok: true, status: 200, json: {}, text: "" }
    },
  }

  const Toast = {
    Show(opts) {
      toasts.push(opts)
      return { Dismiss() {} }
    },
    Info(title, description) {
      return Toast.Show({ title, description, variant: "default" })
    },
    Success(title, description) {
      return Toast.Show({ title, description, variant: "success" })
    },
    Error(title, description) {
      return Toast.Show({ title, description, variant: "error" })
    },
  }

  const Layout = {
    OpenPanel(panelId, openOptions) {
      layoutCalls.push({ panelId, options: openOptions })
      if (state.layoutThrows) throw new Error("no panel API")
    },
    Narrow: () => false,
  }

  Object.assign(services, {
    I18n,
    Store,
    Sessions,
    Models,
    Composer,
    Server,
    Dialog,
    Toast,
    Layout,
  })

  const ui = createUi()
  const ctx = {
    GetService(name) {
      if (!(name in services)) throw new Error(`Unknown service: ${name}`)
      return services[name]
    },
    CreateSignal: () => makeSignal(),
    CreateEditor: (initial) => createEditor(initial),
    Disposing: makeSignal(),
    AddPanel(spec) {
      registered.push({ registry: "panel", spec })
      return { Dispose() {} }
    },
    AddMenuItem(spec) {
      registered.push({ registry: "menu", spec })
      return { Dispose() {} }
    },
    AddSlot(spec) {
      registered.push({ registry: "slot", spec })
      return { Dispose() {} }
    },
    AddSettingsPage(spec) {
      registered.push({ registry: "settings", spec })
      return { Dispose() {} }
    },
  }

  const plugin = {
    defineWindow(setup) {
      return { setup }
    },
  }

  const module = { exports: {} }
  const localRequire = (id) => {
    if (id === "@opencode/plugin") return plugin
    if (id === "@opencode/ui") return ui
    throw new Error(`Unexpected plugin import: ${id}`)
  }
  new Function("require", "module", "exports", source)(localRequire, module, module.exports)
  const windowPlugin = module.exports
  if (!windowPlugin || typeof windowPlugin.setup !== "function") {
    throw new Error("gui/init.js did not export a plugin.defineWindow(...) handler")
  }
  windowPlugin.setup(ctx)

  /* ------------------------------- test API ------------------------------- */

  /* Memo behaves like the host: the build runs again only when the version changes. */
  const memoCache = new Map()
  const memoVersions = new Map()
  const memoBuilds = new Map()
  const view = () => ({
    dark: false,
    reducedMotion: false,
    Memo(key, version, build) {
      memoVersions.set(key, version)
      const cached = memoCache.get(key)
      if (cached && cached.version === version) return cached.node
      const node = build()
      memoCache.set(key, { version, node })
      memoBuilds.set(key, (memoBuilds.get(key) || 0) + 1)
      return node
    },
    Handler(fn) {
      return fn
    },
  })

  const emit = (type, payload = {}) => {
    const signal = signals.get(type)
    if (!signal) return
    signal.Fire({ type, serverId: "sidecar", ...payload })
  }

  const harness = {
    ctx,
    services,
    ui,
    registered,
    missingKeys,
    setModelCalls,
    serverSwitches,
    promptCalls,
    toasts,
    confirmCalls,
    alerts,
    selectCalls,
    layoutCalls,
    get interruptCalls() {
      return state.interruptCalls || 0
    },
    state,
    view,
    emit,
    started(sessionID = state.routedId) {
      emit("session.execution.started", { data: { sessionID } })
    },
    failed(status, message, extra = {}, sessionID = state.routedId) {
      emit("session.execution.failed", { data: { sessionID, error: { status, message, ...extra } } })
    },
    retryScheduled(sessionID, assistantMessageID, error = { status: 500, message: "upstream" }, attempt = 1) {
      emit("session.retry.scheduled", {
        data: { sessionID, assistantMessageID, attempt, error },
      })
    },
    selectModel(sessionID, providerID, id) {
      emit("session.model.selected", { data: { sessionID, model: { id, providerID } } })
    },
    setRouted(sessionID) {
      ensureSession(sessionID)
      state.routedId = sessionID
      Sessions.RoutedChanged.Fire(Sessions.Routed())
    },
    ensureSession,
    setComposerModel(providerId, modelId) {
      state.composerModel = providerId && modelId ? { providerId, modelId } : null
    },
    setComposerActive(value) {
      state.composerActive = value
    },
    setCatalog(entries) {
      state.catalog = entries.map(clone)
    },
    addCatalog(entries) {
      state.catalog.push(...entries.map(clone))
    },
    setConfig(patch) {
      if (patch === null || patch === undefined) {
        storeValue = undefined
        storeVersion++
        storeChanged.Fire(undefined)
        return
      }
      storeValue = { ...(storeValue || {}), ...clone(patch) }
      storeVersion++
      storeChanged.Fire(storeValue)
    },
    config() {
      return storeValue
    },
    memoVersion(key) {
      return memoVersions.get(key)
    },
    memoBuilds(key) {
      return memoBuilds.get(key) || 0
    },
    setLocale(locale) {
      state.locale = locale
    },
    setConfirmAvailable(available) {
      Dialog.ConfirmAsync = available ? confirmFn : undefined
    },
    setConfirmAnswer(answer) {
      state.confirmAnswer = answer
    },
    setSelectAnswer(answer) {
      state.selectAnswer = answer
    },
    setLayoutThrows(value) {
      state.layoutThrows = value
    },
    setModelSwitchFails(value) {
      state.modelSwitchFails = value
    },
    find(registry, id) {
      return registered.find((entry) => entry.registry === registry && entry.spec.id === id)
    },
    dispose() {
      ctx.Disposing.Fire("test")
    },
  }
  return harness
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
