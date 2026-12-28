const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

/* ------------------------------------------------------------------------- */
/* Config                                                                     */
/* ------------------------------------------------------------------------- */

const DEFAULTS = Object.freeze({
  enabled: true,
  notifyOnFallback: true,
  autoRetry: true,
  fallbackOnAnyError: false,
  retryCodes: "429, 408, 500, 502, 503, 504, 529",
  patterns: Object.freeze([]),
  maxAttempts: "10",
  cooldownSeconds: "60",
  timeoutSeconds: "120",
  triggerText: "Continue",
  models: Object.freeze([]),
  confirmModels: Object.freeze([]),
  clickAction: "log",
})

function cloneDefaults() {
  return {
    enabled: DEFAULTS.enabled,
    notifyOnFallback: DEFAULTS.notifyOnFallback,
    autoRetry: DEFAULTS.autoRetry,
    fallbackOnAnyError: DEFAULTS.fallbackOnAnyError,
    retryCodes: DEFAULTS.retryCodes,
    patterns: [],
    maxAttempts: DEFAULTS.maxAttempts,
    cooldownSeconds: DEFAULTS.cooldownSeconds,
    timeoutSeconds: DEFAULTS.timeoutSeconds,
    triggerText: DEFAULTS.triggerText,
    models: [],
    confirmModels: [],
    clickAction: DEFAULTS.clickAction,
  }
}

function stringList(value) {
  if (!Array.isArray(value)) return []
  const list = []
  for (const item of value) {
    if (typeof item === "string") list.push(item)
  }
  return list
}

/** Saved values may be partial or carry old fields; keep only what the schema accepts. */
function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  return {
    enabled: typeof source.enabled === "boolean" ? source.enabled : DEFAULTS.enabled,
    notifyOnFallback:
      typeof source.notifyOnFallback === "boolean" ? source.notifyOnFallback : DEFAULTS.notifyOnFallback,
    autoRetry: typeof source.autoRetry === "boolean" ? source.autoRetry : DEFAULTS.autoRetry,
    fallbackOnAnyError:
      typeof source.fallbackOnAnyError === "boolean" ? source.fallbackOnAnyError : DEFAULTS.fallbackOnAnyError,
    retryCodes: typeof source.retryCodes === "string" ? source.retryCodes : DEFAULTS.retryCodes,
    patterns: stringList(source.patterns),
    maxAttempts: typeof source.maxAttempts === "string" ? source.maxAttempts : DEFAULTS.maxAttempts,
    cooldownSeconds:
      typeof source.cooldownSeconds === "string" ? source.cooldownSeconds : DEFAULTS.cooldownSeconds,
    timeoutSeconds: typeof source.timeoutSeconds === "string" ? source.timeoutSeconds : DEFAULTS.timeoutSeconds,
    triggerText: typeof source.triggerText === "string" ? source.triggerText : DEFAULTS.triggerText,
    models: stringList(source.models),
    confirmModels: stringList(source.confirmModels),
    clickAction: source.clickAction === "last" || source.clickAction === "log" ? source.clickAction : DEFAULTS.clickAction,
  }
}

function cloneConfig(config) {
  return {
    enabled: config.enabled,
    notifyOnFallback: config.notifyOnFallback,
    autoRetry: config.autoRetry,
    fallbackOnAnyError: config.fallbackOnAnyError,
    retryCodes: config.retryCodes,
    patterns: config.patterns.slice(),
    maxAttempts: config.maxAttempts,
    cooldownSeconds: config.cooldownSeconds,
    timeoutSeconds: config.timeoutSeconds,
    triggerText: config.triggerText,
    models: config.models.slice(),
    confirmModels: config.confirmModels.slice(),
    clickAction: config.clickAction,
  }
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

const BUILTIN_PATTERNS = [
  /rate[\s_-]?limit/i,
  /too many requests/i,
  /quota/i,
  /resource exhausted/i,
  /high demand/i,
  /overloaded/i,
  /over capacity/i,
  /capacity is limited/i,
  /per[\s_-]?minute/i,
  /try again (?:later|shortly|in|after)/i,
  /billing/i,
  /insufficient/i,
  /payment required/i,
  /suspended/i,
  /invalid api key/i,
  /api key.*(invalid|expired|missing)/i,
  /unauthorized/i,
  /forbidden/i,
  /model .*(not found|not available|not supported|unavailable)/i,
  /no such model/i,
  /timed? ?out/i,
  /timeout/i,
  /fetch failed/i,
  /network error/i,
  /econn(reset|refused|aborted)/i,
  /socket hang ?up/i,
  /connection.*(reset|refused|closed)/i,
  /bad gateway/i,
  /service unavailable/i,
  /internal server error/i,
  /gateway time-?out/i,
  /upstream/i,
  /api_apicallerror/i,
  /provider returned error/i,
  /provider error/i,
  /invalid_request_error/i,
  /server_error/i,
  /something went wrong/i,
]

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

function parseCodes(value) {
  return value
    .split(/[^0-9]+/)
    .map((part) => Number.parseInt(part, 10))
    .filter((code) => Number.isFinite(code) && code >= 100 && code <= 599)
}

function compilePatterns(patterns) {
  return patterns
    .map((pattern) => pattern.trim())
    .filter(Boolean)
    .map((pattern) => {
      try {
        return new RegExp(pattern, "i")
      } catch {
        return undefined
      }
    })
    .filter((regex) => regex !== undefined)
}

/** Split a chain entry such as "provider/model-id". */
function splitModel(path) {
  if (typeof path !== "string") return undefined
  const trimmed = path.trim()
  const slash = trimmed.indexOf("/")
  if (slash <= 0 || slash === trimmed.length - 1) return undefined
  return { providerId: trimmed.slice(0, slash), modelId: trimmed.slice(slash + 1) }
}

/** Time for the switch log: clock only for today, date and time for older entries. */
function formatLogTime(i18n, at) {
  const style = isToday(at) ? "time" : "monthDayYearTime"
  try {
    return i18n.Date(at, style)
  } catch {
    const date = new Date(at)
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    return isToday(at) ? time : `${date.toLocaleDateString()} ${time}`
  }
}

/** The log keeps today's switches; older ones stay in memory but are not listed. */
function isToday(at) {
  const date = new Date(at)
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

function dayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
}

/** Display name for a model, falling back to its id. */
function modelLabel(model) {
  const name = typeof model.name === "string" ? model.name.trim() : ""
  return name ? name : model.modelId
}

/** Provider and model ids compare case-insensitively, as providers spell them inconsistently. */
function normalize(value) {
  return String(value == null ? "" : value).trim().toLowerCase()
}

function modelIdsMatch(a, b) {
  const left = normalize(a)
  const right = normalize(b)
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`)
}

function modelPath(model) {
  return `${model.providerId}/${model.modelId}`
}

function sameModel(a, b) {
  return normalize(a.providerId) === normalize(b.providerId) && modelIdsMatch(a.modelId, b.modelId)
}

/** Stable key for cooldown and attempt bookkeeping. */
function modelKey(model) {
  return `${normalize(model.providerId)}/${normalize(model.modelId)}`
}

/** Whether switching to this target needs the user's confirmation first. */
function needsConfirmation(entry, target, config) {
  if (config.confirmModels.length === 0) return false
  const path = modelPath(target)
  return config.confirmModels.some((value) => {
    const key = value.trim()
    if (!key) return false
    if (normalize(key) === normalize(entry) || normalize(key) === normalize(path)) return true
    const parsed = splitModel(key)
    return parsed ? sameModel(parsed, target) : false
  })
}

/** Match a chain entry against a live model, tolerating case and provider-prefixed model ids. */
function entryMatches(entry, model) {
  const parsed = splitModel(entry)
  if (!parsed || normalize(parsed.providerId) !== normalize(model.providerId)) return false
  return modelIdsMatch(parsed.modelId, model.modelId)
}

/**
 * Statuses caused by the request itself. Switching models would only hide a bug
 * and would cool models that are perfectly healthy, so these need an explicit
 * status code or a matching pattern to switch.
 */
const NON_RETRY_STATUSES = new Set([400, 413, 414, 415, 422, 499])

/** Machine-readable error kinds reported by the app; they never depend on the provider's language. */
const RETRY_ERROR_TYPES = new Set([
  "provider.auth",
  "provider.billing",
  "provider.free-limit",
  "provider.network",
  "provider.not-found",
  "provider.overloaded",
  "provider.quota",
  "provider.rate-limit",
  "provider.timeout",
  "provider.unavailable",
])

function errorStatus(error) {
  const raw = error && (error.status != null ? error.status : error.statusCode)
  const status = typeof raw === "string" ? Number(raw) : raw
  return typeof status === "number" && Number.isFinite(status) ? status : undefined
}

/** A user cancellation is not a provider failure and must never switch the model. */
function isUserAbort(error) {
  const type = String(error && error.type != null ? error.type : "")
  const name = String(error && error.name != null ? error.name : "")
  if (/abort|cancel/i.test(type) || /abort|cancel/i.test(name)) return true
  return errorStatus(error) === 499
}

function errorBody(error) {
  const body = error && error.response && error.response.body
  if (body == null) return ""
  if (typeof body === "string") return body
  try {
    return JSON.stringify(body)
  } catch {
    return String(body)
  }
}

function matchError(error, config) {
  if (isUserAbort(error)) return undefined

  const status = errorStatus(error)
  const type = String(error && error.type != null ? error.type : "").trim()
  const message = `${error && error.message != null ? error.message : ""} ${errorBody(error)}`.trim()

  // Prefer the machine-readable shape over the wording, so throttling reported
  // in Russian, Chinese or broken English is handled exactly like English.
  if (type && (RETRY_ERROR_TYPES.has(type) || type.startsWith("provider."))) {
    return status !== undefined ? `${type} (HTTP ${status})` : type
  }

  if (status !== undefined) {
    if (parseCodes(config.retryCodes).includes(status)) return `HTTP ${status}`
    if (status >= 400 && !NON_RETRY_STATUSES.has(status)) return `HTTP ${status}`
  }

  for (const regex of BUILTIN_PATTERNS) {
    if (message && regex.test(message)) return message.slice(0, 120)
  }

  for (const regex of compilePatterns(config.patterns)) {
    if (message && regex.test(message)) return `/${regex.source}/`
  }

  if (config.fallbackOnAnyError) return message.slice(0, 120) || "error"

  return undefined
}

/* ------------------------------------------------------------------------- */
/* Model catalog                                                              */
/* ------------------------------------------------------------------------- */

function catalogFor(Models) {
  const models = []
  const providers = []
  const seenProviders = new Set()
  let entries = []
  try {
    const list = Models && typeof Models.List === "function" ? Models.List() : []
    if (Array.isArray(list)) entries = list
  } catch {
    entries = []
  }

  for (const entry of entries) {
    if (!entry || typeof entry.providerId !== "string" || typeof entry.modelId !== "string") continue
    if (!seenProviders.has(entry.providerId)) {
      seenProviders.add(entry.providerId)
      providers.push(entry.providerId)
    }
    let paid = entry.paid === true
    if (!paid) {
      try {
        const info = Models && typeof Models.Get === "function" ? Models.Get(entry.providerId, entry.modelId) : null
        if (info && info.paid === true) paid = true
      } catch {
        // Ignore an unavailable detail lookup; the entry's own flag is enough.
      }
    }
    models.push({
      providerId: entry.providerId,
      modelId: entry.modelId,
      name: typeof entry.name === "string" ? entry.name : undefined,
      paid,
    })
  }

  return { models, providers, available: models.length > 0 || providers.length > 0 }
}

/**
 * Resolve a chain entry to the ids the provider actually uses. Matching ignores
 * case and provider-prefixed model ids, so configs copied from other tools work.
 */
function resolveEntry(entry, catalog) {
  const parsed = splitModel(entry)
  if (!parsed) return undefined
  if (!catalog.available) return parsed

  const model = catalog.models.find(
    (candidate) =>
      normalize(candidate.providerId) === normalize(parsed.providerId) &&
      modelIdsMatch(candidate.modelId, parsed.modelId),
  )
  if (model) return model

  // Keep an entry whose provider is connected but whose model the catalog does
  // not list: `switchModel` decides whether the provider still accepts it.
  const provider = catalog.providers.find((id) => normalize(id) === normalize(parsed.providerId))
  if (provider) return { providerId: provider, modelId: parsed.modelId }

  return undefined
}

/* ------------------------------------------------------------------------- */
/* GUI plugin                                                                 */
/* ------------------------------------------------------------------------- */

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n")
  const Store = ctx.GetService("Store")
  const Sessions = ctx.GetService("Sessions")
  const Models = ctx.GetService("Models")
  const Composer = ctx.GetService("Composer")
  const Server = ctx.GetService("Server")
  const Layout = ctx.GetService("Layout")
  const Dialog = ctx.GetService("Dialog")
  const Toast = ctx.GetService("Toast")

  const t = (key, params) => I18n.T(key, params)
  const log = (...parts) => console.log("[Fallback]", ...parts)
  const run = (promise) => {
    if (promise && typeof promise.catch === "function") {
      promise.catch((cause) => log("unexpected failure", String(cause)))
    }
  }

  /* ------------------------------ persisted config ------------------------------ */

  const store = Store.Value("config", cloneDefaults())
  const config = () => normalizeConfig(store.Get())

  const changed = ctx.CreateSignal()

  const edit = (mutate) => {
    const draft = cloneConfig(config())
    mutate(draft)
    store.Set(draft)
    changed.Fire()
  }

  const reset = () => {
    store.Set(cloneDefaults())
    changed.Fire()
  }

  /** Marks follow the chain entry text, so editing or removing a row also moves its mark. */
  const isConfirmMarked = (entry) => {
    const key = normalize(entry)
    return key.length > 0 && config().confirmModels.some((value) => normalize(value) === key)
  }

  const setConfirmMark = (entry, marked) => {
    const key = normalize(entry)
    if (!key) return
    edit((draft) => {
      const index = draft.confirmModels.findIndex((value) => normalize(value) === key)
      if (marked && index === -1) draft.confirmModels.push(entry.trim())
      if (!marked && index !== -1) draft.confirmModels.splice(index, 1)
    })
  }

  /* ---------------------------------- editors ---------------------------------- */

  const initial = config()

  const fixedEditors = {
    retryCodes: ctx.CreateEditor(initial.retryCodes),
    maxAttempts: ctx.CreateEditor(initial.maxAttempts),
    cooldownSeconds: ctx.CreateEditor(initial.cooldownSeconds),
    timeoutSeconds: ctx.CreateEditor(initial.timeoutSeconds),
    triggerText: ctx.CreateEditor(initial.triggerText),
  }

  const bindFixed = (editor, key) => {
    editor.Changed.Connect((text) => {
      if (config()[key] === text) return
      edit((draft) => {
        draft[key] = text
      })
    })
  }
  bindFixed(fixedEditors.retryCodes, "retryCodes")
  bindFixed(fixedEditors.maxAttempts, "maxAttempts")
  bindFixed(fixedEditors.cooldownSeconds, "cooldownSeconds")
  bindFixed(fixedEditors.timeoutSeconds, "timeoutSeconds")
  bindFixed(fixedEditors.triggerText, "triggerText")

  const syncFixedEditors = (cfg) => {
    for (const key of Object.keys(fixedEditors)) {
      const editor = fixedEditors[key]
      if (!editor.Focused() && editor.Text() !== cfg[key]) editor.SetText(cfg[key])
    }
  }

  const patternRows = []
  const modelRows = []

  const createPatternRow = (value) => {
    const editor = ctx.CreateEditor(value)
    const row = { editor, connection: null }
    row.connection = editor.Changed.Connect((text) => {
      const index = patternRows.indexOf(row)
      if (index === -1) return
      const current = config()
      if (index >= current.patterns.length || current.patterns[index] === text) return
      edit((draft) => {
        if (index < draft.patterns.length) draft.patterns[index] = text
      })
    })
    return row
  }

  const createModelRow = (value) => {
    const editor = ctx.CreateEditor(value)
    const row = { editor, connection: null }
    row.connection = editor.Changed.Connect((text) => {
      const index = modelRows.indexOf(row)
      if (index === -1) return
      const current = config()
      if (index >= current.models.length || current.models[index] === text) return
      edit((draft) => {
        const before = normalize(draft.models[index])
        if (before) {
          const mark = draft.confirmModels.findIndex((entry) => normalize(entry) === before)
          if (mark !== -1) {
            if (text.trim()) draft.confirmModels[mark] = text.trim()
            else draft.confirmModels.splice(mark, 1)
          }
        }
        draft.models[index] = text
      })
    })
    return row
  }

  const ensurePatternRows = (cfg) => {
    while (patternRows.length > cfg.patterns.length) {
      const row = patternRows.pop()
      row.connection.Disconnect()
    }
    while (patternRows.length < cfg.patterns.length) {
      patternRows.push(createPatternRow(cfg.patterns[patternRows.length]))
    }
    for (let i = 0; i < patternRows.length; i++) {
      const editor = patternRows[i].editor
      if (!editor.Focused() && editor.Text() !== cfg.patterns[i]) editor.SetText(cfg.patterns[i])
    }
  }

  const ensureModelRows = (cfg) => {
    while (modelRows.length > cfg.models.length) {
      const row = modelRows.pop()
      row.connection.Disconnect()
    }
    while (modelRows.length < cfg.models.length) {
      modelRows.push(createModelRow(cfg.models[modelRows.length]))
    }
    for (let i = 0; i < modelRows.length; i++) {
      const editor = modelRows[i].editor
      if (!editor.Focused() && editor.Text() !== cfg.models[i]) editor.SetText(cfg.models[i])
    }
  }

  /* -------------------------------- model picker -------------------------------- */

  const canPickModels = () => Boolean(Dialog && typeof Dialog.SelectAsync === "function")

  const toast = (description, variant) => {
    try {
      Toast.Show({
        variant: variant === "success" ? "success" : "error",
        title: t("pickModel"),
        description,
        duration: 5000,
      })
    } catch (cause) {
      log("toast failed", String(cause))
    }
  }

  /** Replace a chain row with a model picked from the live catalog. */
  const pickModel = async (index) => {
    if (!canPickModels()) {
      toast(t("pickModelUnavailable"))
      return
    }

    const catalog = catalogFor(Models)
    const unique = new Map()
    for (const model of catalog.models) {
      if (!unique.has(modelPath(model))) unique.set(modelPath(model), model)
    }
    if (unique.size === 0) {
      toast(t("pickModelEmpty"))
      return
    }

    const options = []
    for (const model of unique.values()) {
      const path = modelPath(model)
      options.push({
        label: modelLabel(model),
        description: model.paid ? `${path} · ${t("modelPaid")}` : path,
        group: model.providerId,
        value: path,
      })
    }

    const current = config().models[index] ? config().models[index].trim() : ""
    let picked
    try {
      picked = await Dialog.SelectAsync({
        title: t("pickModelTitle"),
        placeholder: t("pickModelPlaceholder"),
        options,
        value: current && options.some((option) => normalize(option.value) === normalize(current)) ? current : undefined,
      })
    } catch (cause) {
      log("model picker failed", String(cause))
      return
    }
    if (typeof picked !== "string" || !picked) return

    const model = unique.get(picked)
    const before = normalize(config().models[index] || "")
    edit((draft) => {
      if (index >= draft.models.length) return
      if (before) {
        const mark = draft.confirmModels.findIndex((entry) => normalize(entry) === before)
        if (mark !== -1) draft.confirmModels.splice(mark, 1)
      }
      draft.models[index] = picked
    })

    const row = modelRows[index]
    if (row && row.editor.Text() !== picked) row.editor.SetText(picked)

    if (model && model.paid) {
      setConfirmMark(picked, true)
      toast(t("markedPaid"), "success")
    }
  }

  /** Append the model the routed session is sending prompts with. */
  const addCurrentModel = () => {
    let live
    try {
      const composed = Composer && typeof Composer.Model === "function" ? Composer.Model() : null
      if (composed && composed.providerId && composed.modelId) {
        live = { providerId: composed.providerId, modelId: composed.modelId }
      }
    } catch (cause) {
      log("composer model unavailable", String(cause))
    }
    if (!live) {
      toast(t("currentMissing"))
      return
    }

    const path = modelPath(live)
    if (config().models.some((entry) => normalize(entry) === normalize(path))) {
      toast(t("alreadyInChain"), "success")
      return
    }

    edit((draft) => draft.models.push(path))
  }

  /* ---------------------------------- settings ---------------------------------- */

  const sectionTitleProps = Object.freeze({
    size: 13,
    weight: "medium",
    lineHeight: 16,
    color: "text-chrome",
    noWrap: true,
  })

  const settingsEntries = [
    { id: "local-model-fallback", title: t("title"), description: t("description") },
    { id: "enabled", title: t("entryEnabled"), keywords: "fallback model provider" },
    { id: "auto-retry", title: t("entryResume"), keywords: "resume continue retry" },
    { id: "click-action", title: t("clickAction"), keywords: "badge header button log window" },
    { id: "codes", title: t("entryTrigger"), keywords: "status http 429 500 error" },
    { id: "any-error", title: t("anyError"), keywords: "error pattern" },
    { id: "max-attempts", title: t("entryLimits"), keywords: "attempts cooldown timeout" },
    { id: "models", title: t("entryChain"), keywords: "chain provider model" },
    { id: "trigger", title: t("triggerText"), keywords: "continue prompt" },
  ]

  const switchRow = (id, key, titleKey, descriptionKey, checked, onChange) =>
    ui.settingsRow(
      { id, title: t(titleKey), description: t(descriptionKey) },
      ui.switch({
        key: `${id}-switch`,
        label: t(titleKey),
        checked,
        onChange: (event) => onChange(event != null && event.checked === true),
      }),
    )

  const editorVersions = () => {
    const parts = []
    for (const key of Object.keys(fixedEditors)) parts.push(fixedEditors[key].Version())
    for (const row of patternRows) parts.push(row.editor.Version())
    for (const row of modelRows) parts.push(row.editor.Version())
    return parts.join(",")
  }

  const settingsVersion = () =>
    `${store.Version()}:${changed.Version()}:${I18n.Locale().id}:${dayKey()}:${editorVersions()}`

  const renderSettings = (view) =>
    view.Memo("settings-page", settingsVersion(), () => {
      const cfg = config()
      syncFixedEditors(cfg)
      ensurePatternRows(cfg)
      ensureModelRows(cfg)

      const sections = []

      /* General */
      const generalRows = [
        switchRow("enabled", "enabled", "enabled", "enabledDescription", cfg.enabled, (checked) =>
          edit((draft) => {
            draft.enabled = checked
          }),
        ),
        switchRow("notify", "notify", "notify", "notifyDescription", cfg.notifyOnFallback, (checked) =>
          edit((draft) => {
            draft.notifyOnFallback = checked
          }),
        ),
        switchRow("auto-retry", "auto-retry", "autoRetry", "autoRetryDescription", cfg.autoRetry, (checked) =>
          edit((draft) => {
            draft.autoRetry = checked
          }),
        ),
        ...(cfg.autoRetry
          ? [
              ui.settingsRow(
                { id: "trigger", title: t("triggerText"), description: t("triggerTextDescription") },
                ui.field({
                  key: "trigger-field",
                  editor: fixedEditors.triggerText,
                  label: t("triggerText"),
                  placeholder: "Continue",
                  w: 300,
                }),
              ),
            ]
          : []),
        ui.settingsRow(
          { id: "click-action", title: t("clickAction"), description: t("clickActionDescription") },
          ui.select({
            key: "click-action-select",
            label: t("clickAction"),
            value: cfg.clickAction,
            w: 210,
            options: [
              { value: "last", label: t("clickLast") },
              { value: "log", label: t("clickLog") },
            ],
            onChange: (event) => {
              const value = event != null ? event.value : undefined
              if (value !== "last" && value !== "log") return
              edit((draft) => {
                draft.clickAction = value
              })
            },
          }),
        ),
      ]
      sections.push(
        ui.col({ key: "section-general", w: "full", gap: 8 }, [
          ui.text(t("sectionGeneral"), Object.assign({ key: "section-general-title" }, sectionTitleProps)),
          ui.settingsList({ key: "list-general" }, generalRows),
        ]),
      )

      /* Triggers */
      const triggerRows = [
        ui.settingsRow(
          { id: "codes", title: t("codes"), description: t("codesDescription") },
          ui.field({
            key: "codes-field",
            editor: fixedEditors.retryCodes,
            label: t("codes"),
            placeholder: "429, 500, 502, 503, 504",
            w: 300,
          }),
        ),
        switchRow("any-error", "any-error", "anyError", "anyErrorDescription", cfg.fallbackOnAnyError, (checked) =>
          edit((draft) => {
            draft.fallbackOnAnyError = checked
          }),
        ),
        ui.settingsRow(
          { id: "patterns", title: t("patterns"), description: t("patternsDescription") },
          ui.button({
            key: "add-pattern",
            text: t("addPattern"),
            icon: "plus",
            size: "small",
            variant: "neutral",
            onPress: () =>
              edit((draft) => {
                draft.patterns.push("")
              }),
          }),
        ),
      ]
      for (let i = 0; i < cfg.patterns.length; i++) {
        const n = i + 1
        triggerRows.push(
          ui.settingsRow(
            { id: `pattern-${n}`, title: t("patternN", { n }) },
            ui.row({ key: `pattern-control-${i}`, gap: 6, align: "center", shrink: false }, [
              ui.field({
                key: `pattern-field-${i}`,
                editor: patternRows[i].editor,
                label: t("patternN", { n }),
                placeholder: "billing\\s+suspended",
                w: 300,
              }),
              ui.iconButton({
                key: `pattern-remove-${i}`,
                icon: "trash",
                label: t("remove"),
                help: t("remove"),
                variant: "ghost-muted",
                size: "small",
                onPress: () =>
                  edit((draft) => {
                    if (i < draft.patterns.length) draft.patterns.splice(i, 1)
                  }),
              }),
            ]),
          ),
        )
      }
      sections.push(
        ui.col({ key: "section-triggers", w: "full", gap: 8 }, [
          ui.text(t("sectionTriggers"), Object.assign({ key: "section-triggers-title" }, sectionTitleProps)),
          ui.settingsList({ key: "list-triggers" }, triggerRows),
        ]),
      )

      /* Limits */
      const numberControl = (key, cfgKey, label, suffix) =>
        ui.field({
          key: `${cfgKey}-field`,
          editor: fixedEditors[cfgKey],
          label,
          w: 110,
        })

      const limitRows = [
        ui.settingsRow(
          { id: "max-attempts", title: t("maxAttempts"), description: t("maxAttemptsDescription") },
          numberControl("max-attempts", "maxAttempts", t("maxAttempts")),
        ),
        ui.settingsRow(
          { id: "cooldown", title: t("cooldown"), description: t("cooldownDescription") },
          numberControl("cooldown", "cooldownSeconds", t("cooldown")),
        ),
        ui.settingsRow(
          { id: "timeout", title: t("timeout"), description: t("timeoutDescription") },
          numberControl("timeout", "timeoutSeconds", t("timeout")),
        ),
      ]
      sections.push(
        ui.col({ key: "section-limits", w: "full", gap: 8 }, [
          ui.text(t("sectionLimits"), Object.assign({ key: "section-limits-title" }, sectionTitleProps)),
          ui.settingsList({ key: "list-limits" }, limitRows),
        ]),
      )

      /* Fallback chain */
      const chainRows = []
      for (let i = 0; i < cfg.models.length; i++) {
        const n = i + 1
        const value = cfg.models[i]
        const controls = [
          ui.field({
            key: `model-field-${i}`,
            editor: modelRows[i].editor,
            label: t("modelN", { n }),
            placeholder: "provider/model-id",
            w: 300,
          }),
        ]
        if (canPickModels()) {
          controls.push(
            ui.iconButton({
              key: `model-pick-${i}`,
              icon: "magnifying-glass",
              label: t("pickModel"),
              help: t("pickModel"),
              variant: "ghost-muted",
              size: "small",
              onPress: () => run(pickModel(i)),
            }),
          )
        }
        controls.push(
          ui.row(
            {
              key: `model-confirm-${i}`,
              gap: 6,
              align: "center",
              shrink: false,
              opacity: value.trim() ? 0.8 : 0.4,
            },
            [
              ui.text(t("confirmShort"), { size: 12, color: "text-muted", noWrap: true }),
              ui.switch({
                key: `model-confirm-switch-${i}`,
                label: t("confirmSwitch"),
                checked: isConfirmMarked(value),
                disabled: !value.trim(),
                onChange: (event) => setConfirmMark(value, event != null && event.checked === true),
              }),
            ],
          ),
        )
        controls.push(
          ui.iconButton({
            key: `model-up-${i}`,
            icon: "arrow-up",
            label: t("moveUp"),
            help: t("moveUp"),
            variant: "ghost-muted",
            size: "small",
            disabled: i === 0,
            onPress: () => {
              if (i === 0 || i >= modelRows.length) return
              const moved = modelRows[i]
              modelRows[i] = modelRows[i - 1]
              modelRows[i - 1] = moved
              edit((draft) => {
                if (i >= draft.models.length) return
                const item = draft.models.splice(i, 1)[0]
                draft.models.splice(i - 1, 0, item)
              })
            },
          }),
          ui.iconButton({
            key: `model-down-${i}`,
            icon: "arrow-down-to-line",
            label: t("moveDown"),
            help: t("moveDown"),
            variant: "ghost-muted",
            size: "small",
            disabled: i === cfg.models.length - 1,
            onPress: () => {
              if (i >= cfg.models.length - 1 || i + 1 >= modelRows.length) return
              const moved = modelRows[i]
              modelRows[i] = modelRows[i + 1]
              modelRows[i + 1] = moved
              edit((draft) => {
                if (i + 1 >= draft.models.length) return
                const item = draft.models.splice(i, 1)[0]
                draft.models.splice(i + 1, 0, item)
              })
            },
          }),
          ui.iconButton({
            key: `model-remove-${i}`,
            icon: "trash",
            label: t("remove"),
            help: t("remove"),
            variant: "ghost-muted",
            size: "small",
            onPress: () => {
              const removed = modelRows.splice(i, 1)[0]
              if (removed) removed.connection.Disconnect()
              edit((draft) => {
                if (i >= draft.models.length) return
                const removedEntry = normalize(draft.models[i])
                draft.models.splice(i, 1)
                if (!removedEntry) return
                const mark = draft.confirmModels.findIndex((entry) => normalize(entry) === removedEntry)
                if (mark !== -1) draft.confirmModels.splice(mark, 1)
              })
            },
          }),
        )
        chainRows.push(
          ui.settingsRow(
            { id: i === 0 ? "models" : `model-${n}`, title: t("modelN", { n }) },
            ui.row(
              {
                key: `model-controls-${i}`,
                gap: 6,
                align: "center",
                justify: "end",
                wrap: true,
                shrink: false,
              },
              controls,
            ),
          ),
        )
      }

      const addModelControls = [
        ui.button({
          key: "add-model",
          text: t("addModel"),
          icon: "plus",
          size: "small",
          variant: "neutral",
          onPress: () =>
            edit((draft) => {
              draft.models.push("")
            }),
        }),
      ]
      if (canPickModels()) {
        addModelControls.push(
          ui.button({
            key: "add-current-model",
            text: t("addCurrent"),
            icon: "models",
            size: "small",
            variant: "neutral",
            onPress: addCurrentModel,
          }),
        )
      }
      chainRows.push(
        ui.settingsRow(
          { id: cfg.models.length === 0 ? "models" : "add-model", title: t("addModel") },
          ui.row({ key: "add-model-controls", gap: 6, align: "center", wrap: true, justify: "end", shrink: false }, addModelControls),
        ),
      )
      sections.push(
        ui.col({ key: "section-chain", w: "full", gap: 8 }, [
          ui.text(t("sectionChain"), Object.assign({ key: "section-chain-title" }, sectionTitleProps)),
          ui.settingsList({ key: "list-chain" }, chainRows),
          ui.text(t("modelsDescription"), {
            key: "chain-footer",
            size: 12,
            weight: "regular",
            lineHeight: 16,
            color: "text-faint",
            wrap: true,
          }),
        ]),
      )

      return ui.col({ key: "local-model-fallback-page", w: "full", gap: 32 }, sections)
    })

  try {
    ctx.AddSettingsPage({
      id: "local-model-fallback",
      icon: "models",
      title: t("title"),
      description: t("description"),
      entries: settingsEntries,
      render: (view) => renderSettings(view),
      renderActions: (view) =>
        view.Memo("settings-actions", settingsVersion(), () =>
          ui.button({
            key: "reset-settings",
            text: t("reset"),
            icon: "reset",
            variant: "ghost-muted",
            size: "small",
            onPress: reset,
          }),
        ),
    })
  } catch (cause) {
    log("fallback settings page unavailable", String(cause))
  }

  /* ------------------------------ fallback engine ----------------------------- */

  const attemptsBySession = new Map()
  /** Model key -> timestamp until which that model is skipped. */
  const cooldownUntilByModel = new Map()
  const modelBySession = new Map()
  const lastSetBySession = new Map()
  const serverBySession = new Map()

  const executionBySession = new Map()
  /** Handled `session.retry.scheduled` assistant message ids, so late retries cannot switch twice. */
  const handledRetries = new Map()

  const lastSwitch = {}
  /** Newest first; in memory, one list per session. */
  const switchHistory = {}

  /** How many switches the side log keeps per session. */
  const LOG_LIMIT = 60

  const rememberSwitch = (sessionID, value) => {
    lastSwitch[sessionID] = value
    const previous = switchHistory[sessionID] || []
    switchHistory[sessionID] = [value].concat(previous).slice(0, LOG_LIMIT)
    changed.Fire()
  }

  /** Clearing a session's log must not take the badge with it: they are separate views. */
  const clearSwitchHistory = (sessionID) => {
    if (!switchHistory[sessionID]) return
    delete switchHistory[sessionID]
    changed.Fire()
  }

  const forgetSwitch = (sessionID) => {
    if (!lastSwitch[sessionID]) return
    delete lastSwitch[sessionID]
    changed.Fire()
  }

  let timeout

  const cancelTimeout = () => {
    if (timeout) {
      clearTimeout(timeout.timer)
      timeout = undefined
    }
  }

  if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
    ctx.Disposing.Connect(cancelTimeout)
  }

  const rememberServer = (sessionID, serverKey) => {
    if (typeof serverKey === "string" && serverKey) serverBySession.set(sessionID, serverKey)
  }

  const serverKeyFor = (sessionID, serverKey) => {
    if (typeof serverKey === "string" && serverKey) return serverKey
    return serverBySession.get(sessionID)
  }

  const routedSession = (sessionID) => {
    const session = Sessions.Routed()
    return session && session.id === sessionID ? session : undefined
  }

  const liveSession = (sessionID, serverKey) => {
    const key = serverKeyFor(sessionID, serverKey)
    let session = null
    try {
      session = Sessions.Get(sessionID, key)
    } catch (cause) {
      log("session lookup failed", sessionID, String(cause))
    }
    if (session) {
      rememberServer(sessionID, session.serverId || key)
      return session
    }
    const routed = routedSession(sessionID)
    if (routed) {
      rememberServer(sessionID, routed.serverId || key)
      return routed
    }
    try {
      const list = Sessions.List({ server: key || "*" })
      if (Array.isArray(list)) {
        const found = list.find((candidate) => candidate && candidate.id === sessionID)
        if (found) {
          rememberServer(sessionID, found.serverId || key)
          return found
        }
      }
    } catch {
      // No session list in this build.
    }
    return null
  }

  const encodeUri = (text) =>
    Server && typeof Server.EncodeUri === "function" ? Server.EncodeUri(text) : encodeURIComponent(text)

  const request = async (session, method, path, body) => {
    const options = {}
    if (session && typeof session.serverId === "string" && session.serverId) options.server = session.serverId
    if (session && typeof session.directory === "string" && session.directory) options.directory = session.directory
    return await Server.RequestAsync(method, path, body, options)
  }

  const notify = (title, description, variant) => {
    if (!config().notifyOnFallback) return
    try {
      Toast.Show({ variant, title, description, duration: 5000 })
    } catch (cause) {
      log("toast failed", String(cause))
    }
  }

  const currentModel = (sessionID, serverKey) => {
    if (routedSession(sessionID)) {
      try {
        const live = Composer && typeof Composer.Model === "function" ? Composer.Model() : null
        if (live && live.providerId && live.modelId) {
          const selected = {
            providerId: live.providerId,
            modelId: live.modelId,
            name: typeof live.name === "string" ? live.name : undefined,
          }
          modelBySession.set(sessionID, selected)
          return selected
        }
      } catch (cause) {
        log("composer model unavailable", String(cause))
      }
    }
    const cached = modelBySession.get(sessionID)
    if (cached) return cached
    const session = liveSession(sessionID, serverKey)
    if (session && typeof session.providerId === "string" && typeof session.modelId === "string") {
      const selected = { providerId: session.providerId, modelId: session.modelId }
      modelBySession.set(sessionID, selected)
      return selected
    }
    return undefined
  }

  /** State for the execution in flight, created lazily for servers that do not emit `started`. */
  const executionFor = (sessionID, serverKey) => {
    const existing = executionBySession.get(sessionID)
    if (existing) return existing
    const created = {
      model: currentModel(sessionID, serverKey),
      switched: false,
      resumed: false,
      stopped: false,
    }
    executionBySession.set(sessionID, created)
    return created
  }

  /** A new execution starts on whatever model is selected right now. */
  const beginExecution = (sessionID, serverKey) => {
    const created = {
      model: currentModel(sessionID, serverKey),
      switched: false,
      resumed: false,
      stopped: false,
    }
    executionBySession.set(sessionID, created)
    log("execution started", sessionID, created.model ? modelPath(created.model) : "unknown model")
  }

  const retryHandled = (sessionID, messageID) => {
    if (!messageID) return false
    return handledRetries.get(sessionID) ? handledRetries.get(sessionID).has(String(messageID)) : false
  }

  const markRetryHandled = (sessionID, messageID) => {
    if (!messageID) return
    let seen = handledRetries.get(sessionID)
    if (!seen) {
      seen = new Set()
      handledRetries.set(sessionID, seen)
    }
    seen.add(String(messageID))
    while (seen.size > 50) {
      const oldest = seen.values().next().value
      if (oldest === undefined) break
      seen.delete(oldest)
    }
  }

  const resume = async (sessionID, serverKey) => {
    const session = liveSession(sessionID, serverKey)
    if (!session) return
    try {
      const res = await request(session, "POST", `/api/session/${encodeUri(sessionID)}/prompt`, {
        text: config().triggerText.trim() || "Continue",
      })
      if (res && res.ok === false) log("resume failed", sessionID, res.error || `HTTP ${res.status}`)
    } catch (cause) {
      log("resume failed", sessionID, String(cause))
    }
  }

  const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000

  /** Cooldown for a failed model; a provider's own retry hint wins when it is longer. */
  const cooldownFor = (error, cfg) => {
    const base = Math.max(0, int(cfg.cooldownSeconds, 60)) * 1000
    const retryAfter = Number(error && error.retryAfterMs)
    if (!Number.isFinite(retryAfter) || retryAfter <= base) return base
    return Math.min(retryAfter, MAX_RETRY_AFTER_MS)
  }

  /** Chain entries after the current model, wrapping around. */
  const candidates = (current, cfg) => {
    const chain = cfg.models.map((entry) => entry.trim()).filter(Boolean)
    if (chain.length === 0) return { chain, list: [] }

    let start = 0
    if (current) {
      const index = chain.findIndex((entry) => entryMatches(entry, current))
      if (index !== -1) start = index + 1
    }

    return { chain, list: chain.slice(start).concat(chain.slice(0, start)) }
  }

  const switchTo = async (
    sessionID,
    current,
    reason,
    options,
    execution,
    serverKey,
  ) => {
    const cfg = config()
    if (!cfg.enabled) return

    const session = liveSession(sessionID, serverKey)
    if (!session) return

    log("switch", sessionID, "from", modelPath(current), "reason:", reason)

    // A confirmation dialog leaves the execution running, and a scheduled retry
    // may fire on the old model. Stop it before asking, so nothing spends while
    // the user decides; an approved switch then resumes the turn.
    let interrupted = false
    const interruptNow = async () => {
      if (interrupted) return
      interrupted = true
      try {
        await request(session, "POST", `/api/session/${encodeUri(sessionID)}/interrupt`)
      } catch {
        // The execution may already be over; nothing to stop.
      }
    }

    // The user picked another model since our last switch: this turn starts fresh.
    const lastSet = lastSetBySession.get(sessionID)
    if (lastSet && lastSet !== modelKey(current)) {
      attemptsBySession.delete(sessionID)
      lastSetBySession.delete(sessionID)
    }

    const used = attemptsBySession.get(sessionID) || 0
    const max = Math.max(1, int(cfg.maxAttempts, 10))
    if (used >= max) {
      notify(t("exhaustedTitle"), t("exhaustedBody"), "error")
      return
    }

    const pickedCandidates = candidates(current, cfg)
    const chain = pickedCandidates.chain
    const list = pickedCandidates.list
    if (chain.length === 0) {
      notify(t("exhaustedTitle"), t("noChain"), "error")
      return
    }

    // Resolve entries to the ids the providers actually use before switching.
    const catalog = catalogFor(Models)
    log(
      "catalog",
      catalog.available ? `${catalog.models.length} models / ${catalog.providers.length} providers` : "unavailable",
    )
    const now = Date.now()
    const cooldownMs = Math.max(0, int(cfg.cooldownSeconds, 60)) * 1000
    const skipped = []
    const targets = []
    let cooling = 0

    for (const entry of list) {
      const target = resolveEntry(entry, catalog)
      if (!target) {
        log("skip unresolved", entry)
        skipped.push(entry)
        continue
      }
      const until = cooldownUntilByModel.get(modelKey(target))
      if (until !== undefined && now < until) {
        log("skip cooling", entry, `${Math.ceil((until - now) / 1000)}s left`)
        cooling += 1
        continue
      }
      if (sameModel(target, current)) continue
      targets.push({ entry, target })
    }

    const giveUp = () => {
      if (skipped.length > 0) {
        log("give up: unresolved", skipped.join(", "))
        notify(t("exhaustedTitle"), t("unresolvedBody", { models: skipped.slice(0, 4).join(", ") }), "error")
      } else if (cooling > 0) {
        log("give up: cooling", cooling)
        notify(t("exhaustedTitle"), t("coolingBody"), "error")
      } else {
        log("give up: no targets")
        notify(t("exhaustedTitle"), t("exhaustedBody"), "error")
      }
    }

    if (targets.length === 0) {
      giveUp()
      return
    }

    if (options.cool !== false) {
      const failedKey = modelKey(resolveEntry(modelPath(current), catalog) || current)
      cooldownUntilByModel.set(failedKey, now + (options.coolForMs != null ? options.coolForMs : cooldownMs))
    }

    const ask = Dialog && typeof Dialog.ConfirmAsync === "function" ? Dialog.ConfirmAsync : undefined

    // One decline also skips the other marked models in this attempt: the user
    // asked for a free model, not for another prompt per paid entry.
    let declined = false
    let skippedMarked = 0
    let unavailable = false

    let switched
    for (const targetEntry of targets) {
      const entry = targetEntry.entry
      const target = targetEntry.target
      if (needsConfirmation(entry, target, cfg)) {
        if (declined) {
          log("skip declined", entry)
          skippedMarked += 1
          continue
        }

        // A dialog raised from a background chat interrupts that chat and then
        // waits for an answer nobody can see, so only ask in the open session.
        if (!routedSession(sessionID)) {
          log("skip confirm outside the active chat", entry)
          declined = true
          skippedMarked += 1
          continue
        }

        if (!ask) {
          log("confirmation unavailable", entry)
          unavailable = true
          declined = true
          skippedMarked += 1
          continue
        }

        await interruptNow()
        // The interrupted execution must not resume itself while the dialog waits.
        if (execution) execution.resumed = true

        const details = t("confirmBody", {
          from: modelPath(current),
          reason,
          model: modelPath(target),
        })

        let approved = false
        try {
          approved = await ask({
            title: t("confirmTitle"),
            body: details,
            confirmLabel: t("confirmAction"),
            cancelLabel: t("confirmCancel"),
            destructive: true,
          })
        } catch (cause) {
          log("confirmation failed", entry, String(cause))
        }

        if (!approved) {
          log("declined", entry)
          declined = true
          skippedMarked += 1
          continue
        }

        // A new execution may have started while the dialog was open; its turn
        // must not be switched by a decision about the old one.
        if (execution && executionBySession.get(sessionID) !== execution) {
          log("confirmation superseded", entry)
          return
        }
      }

      // Persist the change on the server first. The composer only updates the UI;
      // a prompt sent before the server knows the new model runs the old one.
      try {
        const res = await request(session, "POST", `/api/session/${encodeUri(sessionID)}/model`, {
          model: { id: target.modelId, providerID: target.providerId },
        })
        if (res && res.ok === false) {
          throw new Error(res.error || `HTTP ${res.status}`)
        }
      } catch (cause) {
        log("switchModel failed", entry, String(cause))
        cooldownUntilByModel.set(modelKey(target), Date.now() + cooldownMs)
        skipped.push(entry)
        continue
      }

      if (routedSession(sessionID)) {
        try {
          const composerActive = !Composer || typeof Composer.Active !== "function" || Composer.Active()
          if (composerActive && Composer && typeof Composer.SetModel === "function") {
            Composer.SetModel(target.providerId, target.modelId)
          }
        } catch (cause) {
          log("setModel rejected", entry, String(cause))
        }
      }

      modelBySession.set(sessionID, target)
      rememberServer(sessionID, session.serverId)
      switched = target
      break
    }

    if (!switched) {
      if (execution && (declined || unavailable)) execution.stopped = true
      if (skippedMarked > 0) {
        log("give up: declined", skippedMarked)
        notify(t("exhaustedTitle"), t(unavailable ? "confirmUnavailable" : "declinedBody"), "error")
      } else {
        giveUp()
      }
      return
    }

    log("switched to", modelPath(switched), "attempt", used + 1, "cool:", options.cool !== false)

    attemptsBySession.set(sessionID, used + 1)
    lastSetBySession.set(sessionID, modelKey(switched))

    if (options.interrupt || interrupted) await interruptNow()

    if (cfg.autoRetry && (options.prompt || interrupted)) await resume(sessionID, serverKeyFor(sessionID, serverKey))

    rememberSwitch(sessionID, {
      from: modelPath(current),
      to: modelPath(switched),
      reason,
      at: Date.now(),
      attempt: used + 1,
    })
    notify(t("switchedTitle"), t("switchedBody", { model: modelPath(switched), reason }), "success")
  }

  const onFailure = (sessionID, error, serverKey) => {
    const cfg = config()
    if (!cfg.enabled) return

    // A failure in a background chat must still advance that chat's chain.
    // Otherwise the chat sits dead until the user notices and presses Continue.
    const session = liveSession(sessionID, serverKey)
    if (!session) return

    // Attribute the failure to the model the execution started on. The composer
    // may already show a different model because of an earlier switch.
    const execution = executionFor(sessionID, serverKey)
    if (execution.stopped) {
      log("ignore failure after a declined switch", sessionID)
      return
    }

    const reason = matchError(error, cfg)
    if (!reason) return

    const model = execution.model || currentModel(sessionID, serverKey)
    if (!model) return

    if (execution.switched) {
      // This execution already caused a switch. Its remaining failures belong to
      // the old model; resume on the currently selected one instead of walking the
      // chain again and cooling healthy models.
      log("stale failure", sessionID, modelPath(model), `(${reason})`, "resumed:", execution.resumed)
      if (!execution.resumed && cfg.autoRetry) {
        execution.resumed = true
        run(resume(sessionID, serverKeyFor(sessionID, serverKey)))
      }
      return
    }

    execution.switched = true
    execution.resumed = cfg.autoRetry

    log("failure", sessionID, modelPath(model), `(${reason})`)
    run(
      switchTo(
        sessionID,
        model,
        reason,
        {
          prompt: cfg.autoRetry,
          coolForMs: cooldownFor(error, cfg),
        },
        execution,
        serverKey,
      ),
    )
  }

  const onRetryScheduled = (sessionID, error, messageID, serverKey) => {
    const cfg = config()
    if (!cfg.enabled) return

    const session = liveSession(sessionID, serverKey)
    if (!session) return

    // The same retry can be announced more than once, and a retry scheduled for
    // an execution that already switched must not trigger another switch.
    if (retryHandled(sessionID, messageID)) {
      log("ignore handled retry", sessionID, String(messageID))
      return
    }

    const reason = matchError(error, cfg) || "retry scheduled"
    const execution = executionFor(sessionID, serverKey)
    if (execution.stopped) {
      markRetryHandled(sessionID, messageID)
      log("ignore retry after a declined switch", sessionID)
      return
    }

    const model = execution.model || currentModel(sessionID, serverKey)
    if (!model) return

    if (execution.switched) {
      markRetryHandled(sessionID, messageID)
      log("ignore retry from switched execution", sessionID, modelPath(model), `(${reason})`)
      return
    }

    execution.switched = true
    markRetryHandled(sessionID, messageID)

    log("retry scheduled", sessionID, modelPath(model), `(${reason})`)
    // The server retries on its own; only the model has to change. If the retry
    // still fails, `execution.failed` resumes the turn on the new model.
    run(switchTo(sessionID, model, reason, { coolForMs: cooldownFor(error, cfg) }, execution, serverKey))
  }

  const armTimeout = (sessionID, serverKey) => {
    const cfg = config()
    const seconds = int(cfg.timeoutSeconds, 120)
    if (seconds <= 0) return

    const session = liveSession(sessionID, serverKey)
    if (!session) return

    cancelTimeout()
    log("arm timeout", sessionID, `${seconds}s`)
    timeout = {
      sessionID,
      timer: setTimeout(() => {
        timeout = undefined
        const cfgNow = config()
        if (!cfgNow.enabled || int(cfgNow.timeoutSeconds, 120) <= 0) return
        const key = serverKeyFor(sessionID, serverKey)
        if (!liveSession(sessionID, key)) return

        const execution = executionFor(sessionID, key)
        if (execution.switched || execution.stopped) return

        const current = execution.model || currentModel(sessionID, key)
        if (!current) return

        execution.switched = true
        execution.resumed = cfgNow.autoRetry

        log("timeout", sessionID, modelPath(current), `${int(cfgNow.timeoutSeconds, 120)}s`)
        run(
          switchTo(
            sessionID,
            current,
            `timeout ${int(cfgNow.timeoutSeconds, 120)}s`,
            {
              interrupt: true,
              prompt: cfgNow.autoRetry,
              cool: false,
            },
            execution,
            key,
          ),
        )
      }, seconds * 1000),
    }
  }

  /* --------------------------- event subscriptions --------------------------- */

  const onEvent = (type, handler) => {
    try {
      const signal = Server.OnEvent(type, { server: "*" })
      if (signal && typeof signal.Connect === "function") {
        signal.Connect((event) => {
          try {
            handler(event || {})
          } catch (cause) {
            log("event handler failed", type, String(cause))
          }
        })
      }
    } catch (cause) {
      log("event subscription failed", type, String(cause))
    }
  }

  const sessionIDOf = (event) => (event && event.data && event.data.sessionID ? event.data.sessionID : undefined)

  const progress = (event) => {
    const sessionID = sessionIDOf(event)
    if (sessionID && timeout && timeout.sessionID === sessionID) cancelTimeout()
  }

  onEvent("session.execution.started", (event) => {
    const sessionID = sessionIDOf(event)
    if (!sessionID) return
    rememberServer(sessionID, event.serverId)
    beginExecution(sessionID, event.serverId)
    armTimeout(sessionID, event.serverId)
  })
  onEvent("session.text.started", progress)
  onEvent("session.reasoning.started", progress)
  onEvent("session.step.started", progress)
  onEvent("session.tool.called", progress)
  onEvent("permission.asked", progress)
  onEvent("session.execution.interrupted", progress)
  onEvent("session.idle", progress)

  onEvent("session.execution.succeeded", (event) => {
    progress(event)
    const sessionID = sessionIDOf(event)
    if (!sessionID) return
    attemptsBySession.delete(sessionID)
    lastSetBySession.delete(sessionID)
    executionBySession.delete(sessionID)
    handledRetries.delete(sessionID)
  })

  onEvent("session.execution.failed", (event) => {
    progress(event)
    const sessionID = sessionIDOf(event)
    if (!sessionID) return
    onFailure(sessionID, event.data.error, event.serverId)
  })

  onEvent("session.retry.scheduled", (event) => {
    progress(event)
    const sessionID = sessionIDOf(event)
    if (!sessionID) return
    const data = event.data || {}
    onRetryScheduled(sessionID, data.error, data.assistantMessageID, event.serverId)
  })

  onEvent("session.model.selected", (event) => {
    const data = event && event.data
    if (!data || !data.sessionID) return
    const sessionID = data.sessionID
    rememberServer(sessionID, event.serverId)
    const model = data.model
    if (!model || !model.providerID || !model.id) return
    const selected = { providerId: model.providerID, modelId: model.id }
    modelBySession.set(sessionID, selected)

    // A manual choice replaces the story the badge tells.
    const badge = lastSwitch[sessionID]
    const badgeTarget = badge ? splitModel(badge.to) : undefined
    if (badgeTarget && !sameModel(badgeTarget, selected)) forgetSwitch(sessionID)

    // A model change makes the old first-token watchdog meaningless.
    if (timeout && timeout.sessionID === sessionID) cancelTimeout()

    // A running execution still belongs to the model it started on. Do not
    // let its failures be blamed on the freshly selected model.
    const execution = executionBySession.get(sessionID)
    if (execution && execution.model && !sameModel(execution.model, selected)) {
      execution.switched = true
    }
  })

  /* -------------------------------- badge + log ------------------------------- */

  /** Open this session's switch log in the side panel; false when the host cannot. */
  const openLog = (sessionID) => {
    if (!sessionID) return false
    try {
      if (!Layout || typeof Layout.OpenPanel !== "function") return false
      Layout.OpenPanel("log", { sessionId: sessionID })
      return true
    } catch (cause) {
      log("log panel open failed", String(cause))
      return false
    }
  }

  try {
  ctx.AddPanel({
    id: "log",
    title: t("logTitle"),
    icon: "arrow-undo-down",
    width: 340,
    mobile: { title: t("logTitle"), order: 20, kind: "menu", icon: "arrow-undo-down" },
    render(view, props) {
      const sessionID = props && props.sessionId ? props.sessionId : ""
      const all = sessionID ? switchHistory[sessionID] || [] : []
      const entries = []
      for (const entry of all) {
        if (isToday(entry.at)) entries.push(entry)
      }
      const version = `${changed.Version()}:${sessionID}:${I18n.Locale().id}:${view.dark ? "d" : "l"}:${dayKey()}:${entries.length}`
      return view.Memo("log-panel", version, () => {
        const head = ui.row({ key: "log-head", w: "full", px: 12, py: 10, gap: 8, align: "center", shrink: false }, [
          ui.text(t("logTitle"), { key: "log-title", size: 12, weight: "semibold", color: "text-chrome", grow: 1, noWrap: true }),
          entries.length > 0
            ? ui.button({
                key: "log-clear",
                text: t("logClear"),
                icon: "trash",
                size: "small",
                variant: "ghost-muted",
                onPress: () => clearSwitchHistory(sessionID),
              })
            : null,
        ])

        const body = []
        if (entries.length === 0) {
          body.push(
            ui.col({ key: "log-empty", w: "full", px: 12, pt: 12 }, [
              ui.text(t("logEmpty"), { size: 12, weight: "regular", lineHeight: 16, color: "text-muted", wrap: true }),
            ]),
          )
        } else {
          const rows = []
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i]
            if (i > 0) rows.push(ui.divider({ key: `log-div-${i}`, color: "border-weak" }))
            rows.push(
              ui.col({ key: `log-row-${i}-${entry.at}`, w: "full", gap: 2, py: 8, shrink: false }, [
                ui.text(formatLogTime(I18n, entry.at), {
                  key: `log-time-${i}`,
                  size: 11,
                  weight: "regular",
                  lineHeight: 14,
                  color: "text-faint",
                  tabular: true,
                  noWrap: true,
                }),
                ui.text(`${entry.from} → ${entry.to}`, {
                  key: `log-models-${i}`,
                  size: 12,
                  weight: "regular",
                  lineHeight: 16,
                  color: "text-chrome",
                  wrap: true,
                }),
                ui.text(
                  entry.attempt ? `${entry.reason} · ${t("logAttempt", { n: entry.attempt })}` : entry.reason,
                  {
                    key: `log-reason-${i}`,
                    size: 11,
                    weight: "regular",
                    lineHeight: 15,
                    color: "text-muted",
                    wrap: true,
                  },
                ),
              ]),
            )
          }
          body.push(
            ui.col(
              { key: "log-scroll", w: "full", grow: 1, minH: 0, scrollY: true, px: 12, pt: 4, pb: 12 },
              rows,
            ),
          )
        }

        return ui.col({ key: "log-panel", w: "full", h: "full", gap: 0, fill: "bg-base" }, [
          head,
          ui.divider({ key: "log-head-divider", color: "border-base", shrink: false }),
          ...body,
        ])
      })
    },
  })
  } catch (cause) {
    log("fallback log panel unavailable", String(cause))
  }

  try {
    ctx.AddMenuItem({
      id: "log",
      menu: "session.panel",
      title: t("logTitle"),
      icon: "arrow-undo-down",
      run: (sessionID) => {
        let target = sessionID
        if (!target) {
          const routed = Sessions.Routed()
          if (routed) target = routed.id
        }
        if (target) openLog(target)
      },
    })
  } catch (cause) {
    log("fallback log menu unavailable", String(cause))
  }

  const showLast = (details) => {
    const title = t("badgeTitle")
    try {
      if (Dialog && typeof Dialog.AlertAsync === "function") {
        const pending = Dialog.AlertAsync({ title, body: details })
        if (pending && typeof pending.catch === "function") {
          pending.catch((cause) => log("alert failed", String(cause)))
        }
        return
      }
    } catch (cause) {
      log("alert failed", String(cause))
    }
    try {
      Toast.Show({ variant: "success", title, description: details, duration: 8000 })
    } catch (cause) {
      log("toast failed", String(cause))
    }
  }

  try {
    ctx.AddSlot({
      id: "header-badge",
      at: "session.header",
      order: 10,
      render(view, props) {
        const sessionID = props && props.sessionId ? props.sessionId : ""
        if (!sessionID || props.active !== true) return null
        const value = lastSwitch[sessionID]
        if (!value) return null

        const details = t("badgeDetails", { from: value.from, to: value.to, reason: value.reason })
        const version = `${changed.Version()}:${sessionID}:${props.compact === true ? "c" : "w"}:${I18n.Locale().id}:${value.from}|${value.to}|${value.reason}`
        return view.Memo(`badge-${sessionID}`, version, () => {
          const show = () => {
            // The settings row decides: today's log in the side panel, or the last switch in a window.
            if (config().clickAction === "log" && openLog(sessionID)) return
            showLast(details)
          }

          if (props.compact === true) {
            return ui.iconButton({
              key: "fallback-badge",
              icon: "arrow-undo-down",
              label: t("badgeAria"),
              help: details,
              variant: "ghost-muted",
              size: "small",
              onPress: show,
            })
          }
          return ui.button({
            key: "fallback-badge",
            text: t("badge"),
            icon: "arrow-undo-down",
            help: details,
            variant: "ghost-muted",
            size: "small",
            onPress: show,
          })
        })
      },
    })
  } catch (cause) {
    log("header badge unavailable", String(cause))
  }
})
