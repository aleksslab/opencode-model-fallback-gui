export async function runUi(t) {
  const { check, createHarness, tick, en, ru, manifest, pkg, findByKey, findAll, textOf } = t

  /* ------------------------ packaging and registration ------------------- */
  check(
    "manifest matches package and declares the Psychoscript contract",
    manifest.includes('id = "local-model-fallback"') &&
      manifest.includes('version = "2.4.0"') &&
      manifest.includes('contract = "1.23"') &&
      manifest.includes('entry = "init.js"') &&
      manifest.includes('capabilities = ["server-write"]') &&
      manifest.includes('name = "config"') &&
      pkg.version === "2.4.0" &&
      pkg.exports["./gui-experimental"] === "./gui/plugin.toml" &&
      pkg.files.includes("gui") &&
      pkg.files.includes("index.js") &&
      !pkg.dependencies,
    JSON.stringify({ pkg, manifest }),
  )
  check(
    "English and Russian catalogs have the same non-empty keys",
    JSON.stringify(Object.keys(en).sort()) === JSON.stringify(Object.keys(ru).sort()) &&
      Object.values(en).every((value) => typeof value === "string" && value.length > 0) &&
      Object.values(ru).every((value) => typeof value === "string" && value.length > 0),
  )

  const h = createHarness()
  check(
    "settings page, log panel, menu item and header badge registered",
    h.registered.length === 4 &&
      Boolean(h.find("settings", "local-model-fallback")) &&
      Boolean(h.find("panel", "log")) &&
      Boolean(h.find("menu", "log")) &&
      Boolean(h.find("slot", "header-badge")),
    JSON.stringify(h.registered.map((entry) => `${entry.registry}:${entry.spec.id}`)),
  )
  const settingsSpec = h.find("settings", "local-model-fallback").spec
  const panelSpec = h.find("panel", "log").spec
  const menuSpec = h.find("menu", "log").spec
  const slotSpec = h.find("slot", "header-badge").spec
  check(
    "contributions use the 2.6.7 registration fields",
    settingsSpec.icon === "models" &&
      Array.isArray(settingsSpec.entries) &&
      settingsSpec.entries.length > 0 &&
      panelSpec.width === 340 &&
      panelSpec.render instanceof Function &&
      menuSpec.menu === "session.panel" &&
      menuSpec.run instanceof Function &&
      slotSpec.at === "session.header" &&
      slotSpec.render instanceof Function,
  )

  /* ----------------------------- settings UI ----------------------------- */
  let tree = settingsSpec.render(h.view(), {})
  check(
    "settings page renders English text",
    settingsSpec.title === en.title &&
      textOf(tree).includes(en.sectionGeneral) &&
      textOf(tree).includes(en.sectionChain) &&
      Boolean(findByKey(tree, "trigger-field")),
    textOf(tree).slice(0, 200),
  )
  const actionTree = settingsSpec.renderActions(h.view())
  check("settings actions expose Reset", Boolean(findByKey(actionTree, "reset-settings")))
  check("settings render knows every translation key", h.missingKeys.size === 0, [...h.missingKeys].join(", "))

  /* The host only treats a ui.field as editable while its memo version follows Editor.Version. */
  const pageVersion = h.memoVersion("settings-page")
  const pageBuilds = h.memoBuilds("settings-page")
  const cachedTree = settingsSpec.render(h.view(), {})
  check(
    "settings memo reuses its cached tree when nothing changed",
    cachedTree === tree && h.memoBuilds("settings-page") === pageBuilds,
  )
  const triggerEditor = findByKey(tree, "trigger-field").props.editor
  triggerEditor.Focus()
  const focusedTree = settingsSpec.render(h.view(), {})
  check(
    "settings memo version tracks editor focus",
    focusedTree !== tree &&
      h.memoVersion("settings-page") !== pageVersion &&
      h.memoBuilds("settings-page") === pageBuilds + 1,
  )
  triggerEditor.Blur()
  tree = settingsSpec.render(h.view(), {})

  const enabledSwitch = findByKey(tree, "enabled-switch")
  check("enabled switch reflects the stored default", enabledSwitch?.props.checked === true)
  enabledSwitch.props.onChange({ checked: false })
  check("enabled switch persists false", h.config().enabled === false)
  tree = settingsSpec.render(h.view(), {})
  check("enabled switch re-renders from the store", findByKey(tree, "enabled-switch")?.props.checked === false)
  findByKey(tree, "enabled-switch").props.onChange({ checked: true })
  check("enabled switch persists true", h.config().enabled === true)

  tree = settingsSpec.render(h.view(), {})
  const clickSelect = findByKey(tree, "click-action-select")
  clickSelect.props.onChange({ value: "last" })
  check("click action select persists last", h.config().clickAction === "last")
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "click-action-select").props.onChange({ value: "bogus" })
  check("click action select ignores unknown values", h.config().clickAction === "last")
  findByKey(tree, "click-action-select").props.onChange({ value: "log" })
  check("click action select persists log", h.config().clickAction === "log")

  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "auto-retry-switch").props.onChange({ checked: false })
  tree = settingsSpec.render(h.view(), {})
  check(
    "resume text row hides when auto-resume is off",
    h.config().autoRetry === false && !findByKey(tree, "trigger-field"),
  )
  findByKey(tree, "auto-retry-switch").props.onChange({ checked: true })
  tree = settingsSpec.render(h.view(), {})
  check(
    "resume text row shows when auto-resume is on",
    h.config().autoRetry === true && Boolean(findByKey(tree, "trigger-field")),
  )

  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "codes-field").props.editor.type("429, 500")
  findByKey(tree, "maxAttempts-field").props.editor.type("3")
  findByKey(tree, "cooldownSeconds-field").props.editor.type("15")
  findByKey(tree, "timeoutSeconds-field").props.editor.type("45")
  findByKey(tree, "trigger-field").props.editor.type("Продолжай")
  check(
    "fixed fields persist values as strings",
    h.config().retryCodes === "429, 500" &&
      h.config().maxAttempts === "3" &&
      h.config().cooldownSeconds === "15" &&
      h.config().timeoutSeconds === "45" &&
      h.config().triggerText === "Продолжай",
    JSON.stringify({ ...h.config(), patterns: undefined, models: undefined, confirmModels: undefined }),
  )

  // Patterns: add, type, engine match, remove.
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-pattern").props.onPress()
  check("add pattern appends an empty row", JSON.stringify(h.config().patterns) === JSON.stringify([""]))
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "pattern-field-0").props.editor.type("billing\\s+suspended")
  check("pattern editor persists its text", h.config().patterns[0] === "billing\\s+suspended")
  findByKey(tree, "add-pattern").props.onPress()
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "pattern-field-1").props.editor.type("second pattern")
  check(
    "second pattern row is independent",
    JSON.stringify(h.config().patterns) === JSON.stringify(["billing\\s+suspended", "second pattern"]),
    JSON.stringify(h.config().patterns),
  )
  findByKey(tree, "pattern-remove-0").props.onPress()
  check(
    "removing the first pattern shifts the rest",
    JSON.stringify(h.config().patterns) === JSON.stringify(["second pattern"]),
    JSON.stringify(h.config().patterns),
  )

  // Reset returns everything to the published defaults.
  tree = settingsSpec.render(h.view(), {})
  findByKey(settingsSpec.renderActions(h.view()), "reset-settings").props.onPress()
  check(
    "reset restores published defaults",
    h.config().enabled === true &&
      h.config().retryCodes === "429, 408, 500, 502, 503, 504, 529" &&
      h.config().maxAttempts === "10" &&
      h.config().triggerText === "Continue" &&
      h.config().timeoutSeconds === "120" &&
      h.config().patterns.length === 0 &&
      h.config().models.length === 0 &&
      h.config().confirmModels.length === 0 &&
      h.config().clickAction === "log",
    JSON.stringify(h.config()),
  )

  /* ---------------------------- chain editing ---------------------------- */
  h.setCatalog([
    { providerId: "Omega", modelId: "model-free-x", name: "Free X", free: true },
    { providerId: "Omega", modelId: "model-paid", name: "Paid", paid: true },
  ])
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-model").props.onPress()
  tree = settingsSpec.render(h.view(), {})
  check("add model appends an empty row", JSON.stringify(h.config().models) === JSON.stringify([""]))
  findByKey(tree, "model-field-0").props.editor.type("ProviderA/model-a")
  check("model field persists its text", h.config().models[0] === "ProviderA/model-a")
  tree = settingsSpec.render(h.view(), {})
  const confirmSwitch = findByKey(tree, "model-confirm-switch-0")
  check("new unmarked model is not marked Ask first", confirmSwitch.props.checked === false)
  confirmSwitch.props.onChange({ checked: true })
  check("Ask first marks the chain entry", JSON.stringify(h.config().confirmModels) === JSON.stringify(["ProviderA/model-a"]))
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "model-field-0").props.editor.type("ProviderA/model-renamed")
  check(
    "renaming a marked model moves its Ask first mark",
    JSON.stringify(h.config().models) === JSON.stringify(["ProviderA/model-renamed"]) &&
      JSON.stringify(h.config().confirmModels) === JSON.stringify(["ProviderA/model-renamed"]),
    JSON.stringify({ models: h.config().models, confirm: h.config().confirmModels }),
  )

  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-model").props.onPress()
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "model-field-1").props.editor.type("ProviderB/model-b")
  findByKey(tree, "model-up-1").props.onPress()
  check(
    "move up reorders rows and editors",
    JSON.stringify(h.config().models) === JSON.stringify(["ProviderB/model-b", "ProviderA/model-renamed"]),
    JSON.stringify(h.config().models),
  )
  tree = settingsSpec.render(h.view(), {})
  check("moved editor text follows its row", findByKey(tree, "model-field-0").props.editor.Text() === "ProviderB/model-b")
  findByKey(tree, "model-down-0").props.onPress()
  check(
    "move down restores the order",
    JSON.stringify(h.config().models) === JSON.stringify(["ProviderA/model-renamed", "ProviderB/model-b"]),
    JSON.stringify(h.config().models),
  )
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "model-remove-0").props.onPress()
  check(
    "removing a marked row drops its mark",
    JSON.stringify(h.config().models) === JSON.stringify(["ProviderB/model-b"]) &&
      h.config().confirmModels.length === 0,
    JSON.stringify({ models: h.config().models, confirm: h.config().confirmModels }),
  )

  // Picking from the catalog marks paid models automatically.
  h.setConfig({ models: [""], confirmModels: [] })
  tree = settingsSpec.render(h.view(), {})
  h.setSelectAnswer("Omega/model-paid")
  findByKey(tree, "model-pick-0").props.onPress()
  await tick()
  check(
    "model picker offers catalog models grouped by provider",
    h.selectCalls.at(-1)?.title === en.pickModelTitle &&
      h.selectCalls.at(-1)?.options.some((option) => option.value === "Omega/model-free-x" && option.group === "Omega") &&
      h.selectCalls.at(-1)?.options.some(
        (option) => option.value === "Omega/model-paid" && String(option.description).includes(en.modelPaid),
      ),
    JSON.stringify(h.selectCalls.at(-1)),
  )
  check(
    "picking a paid model sets the row and Ask first mark",
    h.config().models[0] === "Omega/model-paid" &&
      JSON.stringify(h.config().confirmModels) === JSON.stringify(["Omega/model-paid"]) &&
      h.toasts.at(-1)?.description === en.markedPaid &&
      h.toasts.at(-1)?.variant === "success",
    JSON.stringify({ models: h.config().models, confirm: h.config().confirmModels, toast: h.toasts.at(-1) }),
  )
  tree = settingsSpec.render(h.view(), {})
  check("picker syncs the field editor", findByKey(tree, "model-field-0").props.editor.Text() === "Omega/model-paid")
  check("picker reflects the Ask first mark", findByKey(tree, "model-confirm-switch-0").props.checked === true)
  h.setSelectAnswer(null)
  findByKey(tree, "model-pick-0").props.onPress()
  await tick()
  check("picker preselects the current chain entry", h.selectCalls.at(-1)?.value === "Omega/model-paid")

  // Add current model uses Composer.Model and avoids duplicates.
  h.setConfig({ models: [] })
  h.setComposerModel("Omega", "model-free-x")
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-current-model").props.onPress()
  check("add current model appends the composer model", JSON.stringify(h.config().models) === JSON.stringify(["Omega/model-free-x"]))
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-current-model").props.onPress()
  check(
    "add current model avoids duplicates",
    h.config().models.length === 1 && h.toasts.at(-1)?.description === en.alreadyInChain,
    JSON.stringify({ models: h.config().models, toast: h.toasts.at(-1) }),
  )
  h.setComposerModel(null)
  tree = settingsSpec.render(h.view(), {})
  findByKey(tree, "add-current-model").props.onPress()
  check("add current model explains a missing selection", h.toasts.at(-1)?.description === en.currentMissing)

  // Invalid stored values are normalized.
  h.setConfig({ enabled: "yes", patterns: [1, "ok"], clickAction: "other", models: "nope" })
  tree = settingsSpec.render(h.view(), {})
  check(
    "invalid stored config falls back to defaults safely",
    findByKey(tree, "enabled-switch")?.props.checked === true &&
      Boolean(findByKey(tree, "pattern-field-0")) &&
      !findByKey(tree, "pattern-field-1") &&
      !findByKey(tree, "model-field-0") &&
      findByKey(tree, "click-action-select")?.props.value === "log",
    JSON.stringify(h.config()),
  )

  /* ------------------------- engine uses edited config ------------------- */
  const hEdit = createHarness()
  const pageEdit = hEdit.find("settings", "local-model-fallback").spec
  let editTree = pageEdit.render(hEdit.view(), {})
  findByKey(editTree, "trigger-field").props.editor.type("Продолжай")
  findByKey(editTree, "add-pattern").props.onPress()
  editTree = pageEdit.render(hEdit.view(), {})
  findByKey(editTree, "pattern-field-0").props.editor.type("billing\\s+suspended")
  hEdit.setConfig({ models: ["ProviderA/model-a"], cooldownSeconds: "0" })
  hEdit.setRouted("ses_edit")
  hEdit.setComposerModel("Seed", "seed")
  hEdit.started("ses_edit")
  hEdit.failed(undefined, "billing suspended", {}, "ses_edit")
  await tick()
  check(
    "saved trigger text and custom pattern drive the engine",
    hEdit.setModelCalls[0] === "ProviderA/model-a" && hEdit.promptCalls.at(-1)?.text === "Продолжай",
    JSON.stringify({ calls: hEdit.setModelCalls, prompts: hEdit.promptCalls }),
  )

  /* ---------------------------- Russian render --------------------------- */
  hEdit.setLocale("ru")
  const ruTree = pageEdit.render(hEdit.view(), {})
  check(
    "settings page renders Russian catalog text",
    textOf(ruTree).includes(ru.sectionGeneral) &&
      textOf(ruTree).includes(ru.sectionChain) &&
      Boolean(findByKey(ruTree, "trigger-field")),
    textOf(ruTree).slice(0, 200),
  )
  hEdit.setLocale("en")

  /* ------------------------- badge, log panel, menu ---------------------- */
  const h3 = createHarness({
    config: {
      autoRetry: false,
      cooldownSeconds: "0",
      models: ["ProviderA/model-a", "ProviderB/model-b"],
    },
  })
  h3.setRouted("ses_badge")
  h3.setComposerModel("Seed", "seed")
  h3.started("ses_badge")
  h3.failed(429, "rate limit exceeded")
  await tick()
  const panel = h3.find("panel", "log").spec
  const badgeSlot = h3.find("slot", "header-badge").spec
  const menu = h3.find("menu", "log").spec

  check("inactive or sessionless header slots render nothing", badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: false }) === null && badgeSlot.render(h3.view(), { active: true }) === null)

  const badge = badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true, compact: false })
  const badgeButton = findByKey(badge, "fallback-badge")
  check(
    "wide badge shows the Fallback button with details",
    badgeButton?.kind === "button" &&
      badgeButton.props.text === en.badge &&
      badgeButton.props.icon === "arrow-undo-down" &&
      String(badgeButton.props.help).includes("Seed/seed") &&
      String(badgeButton.props.help).includes("ProviderA/model-a") &&
      String(badgeButton.props.help).includes("HTTP 429"),
    JSON.stringify(badgeButton),
  )
  const compactBadge = badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true, compact: true })
  const compactButton = findByKey(compactBadge, "fallback-badge")
  check(
    "compact badge is an icon button with an aria label",
    compactButton?.kind === "iconButton" &&
      compactButton.props.icon === "arrow-undo-down" &&
      compactButton.props.label === en.badgeAria &&
      String(compactButton.props.help).includes("ProviderA/model-a"),
    JSON.stringify(compactButton),
  )

  // Default click opens today's log in the side panel.
  badgeButton.props.onPress()
  check(
    "badge click opens the log panel by default",
    h3.layoutCalls.length === 1 &&
      h3.layoutCalls[0].panelId === "log" &&
      h3.layoutCalls[0].options?.sessionId === "ses_badge" &&
      h3.alerts.length === 0,
    JSON.stringify({ layout: h3.layoutCalls, alerts: h3.alerts }),
  )

  // If the host cannot open panels, the badge falls back to the last-switch dialog.
  h3.setLayoutThrows(true)
  badgeButton.props.onPress()
  check(
    "badge falls back to a dialog when panels are unavailable",
    h3.alerts.length === 1 &&
      h3.alerts[0].title === en.badgeTitle &&
      String(h3.alerts[0].body).includes("ProviderA/model-a"),
    JSON.stringify(h3.alerts),
  )
  h3.setLayoutThrows(false)

  // With "last" selected, the badge never opens the panel.
  const beforeLastLayout = h3.layoutCalls.length
  h3.setConfig({ clickAction: "last" })
  badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true }).props.onPress()
  check(
    "badge click shows the last switch when configured",
    h3.layoutCalls.length === beforeLastLayout && h3.alerts.length === 2,
    JSON.stringify({ layout: h3.layoutCalls, alerts: h3.alerts.length }),
  )
  h3.setConfig({ clickAction: "log" })

  // Log panel rendering.
  const logTree = panel.render(h3.view(), { sessionId: "ses_badge", placement: "side" })
  const logText = textOf(logTree)
  check(
    "log panel lists today's switch with both models and the reason",
    logText.includes(en.logTitle) &&
      logText.includes("Seed/seed → ProviderA/model-a") &&
      logText.includes("HTTP 429 · attempt 1") &&
      Boolean(findByKey(logTree, "log-clear")),
    logText,
  )
  const emptyTree = panel.render(h3.view(), { sessionId: "ses_other", placement: "side" })
  check("log panel is per session and empty for another chat", textOf(emptyTree).includes(en.logEmpty))

  // A second switch is listed newest first.
  h3.started("ses_badge")
  h3.failed(500, "upstream connect error")
  await tick()
  const twoTree = panel.render(h3.view(), { sessionId: "ses_badge", placement: "side" })
  const twoText = textOf(twoTree)
  check(
    "log panel keeps switches newest first",
    twoText.includes("ProviderA/model-a → ProviderB/model-b") &&
      twoText.includes("Seed/seed → ProviderA/model-a") &&
      twoText.indexOf("ProviderA/model-a → ProviderB/model-b") < twoText.indexOf("Seed/seed → ProviderA/model-a"),
    twoText,
  )
  const ruLog = (() => {
    h3.setLocale("ru")
    const rendered = textOf(panel.render(h3.view(), { sessionId: "ses_badge", placement: "side" }))
    const renderedBadge = findByKey(badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true }), "fallback-badge")
    h3.setLocale("en")
    return { rendered, renderedBadge }
  })()
  check(
    "log panel and badge render Russian text on demand",
    ruLog.rendered.includes(ru.logTitle) && ruLog.renderedBadge?.props.text === ru.badge,
    JSON.stringify({ title: ru.logTitle, badge: ruLog.renderedBadge?.props.text }),
  )

  // Clear empties only the log; the badge stays.
  findByKey(twoTree, "log-clear").props.onPress()
  const clearedTree = panel.render(h3.view(), { sessionId: "ses_badge", placement: "side" })
  const badgeAfterClear = findByKey(badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true }), "fallback-badge")
  check(
    "Clear empties the log without removing the badge",
    textOf(clearedTree).includes(en.logEmpty) && Boolean(badgeAfterClear),
    textOf(clearedTree),
  )

  // A manual model selection replaces the badge story but keeps the log.
  h3.started("ses_badge")
  h3.failed(429, "rate limit exceeded")
  await tick()
  h3.selectModel("ses_badge", "Manual", "manual-x")
  const badgeAfterManual = badgeSlot.render(h3.view(), { sessionId: "ses_badge", active: true })
  const logAfterManual = textOf(panel.render(h3.view(), { sessionId: "ses_badge", placement: "side" }))
  check(
    "manual model selection clears the badge and keeps the log",
    badgeAfterManual === null && logAfterManual.includes("ProviderB/model-b → ProviderA/model-a"),
    JSON.stringify({ badge: badgeAfterManual, log: logAfterManual }),
  )

  // Menu item opens the log for the passed session or the routed one.
  const menuBefore = h3.layoutCalls.length
  menu.run("ses_menu_target")
  menu.run()
  check(
    "log menu item opens the log for the requested or routed session",
    h3.layoutCalls.length === menuBefore + 2 &&
      h3.layoutCalls[menuBefore].options?.sessionId === "ses_menu_target" &&
      h3.layoutCalls[menuBefore + 1].options?.sessionId === "ses_badge",
    JSON.stringify(h3.layoutCalls.slice(menuBefore)),
  )

  check(
    "no translation keys were missing during UI tests",
    h3.missingKeys.size === 0 && hEdit.missingKeys.size === 0,
    [...h.missingKeys, ...h3.missingKeys, ...hEdit.missingKeys].join(", "),
  )

  h.dispose()
  hEdit.dispose()
  h3.dispose()
}
