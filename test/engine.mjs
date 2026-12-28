export async function runEngine(t) {
  const { check, createHarness, tick, sleep, en } = t
  const h = createHarness()

  /* ------------------------------ defaults ------------------------------ */
  const defaults = h.config()
  check("published defaults have no models", defaults.models.length === 0)
  check("published defaults have no patterns", defaults.patterns.length === 0)
  check("published defaults confirm no models", defaults.confirmModels.length === 0)
  check("the badge opens the log by default", defaults.clickAction === "log")
  check(
    "defaults include the safe timeout and resume text",
    defaults.timeoutSeconds === "120" && defaults.triggerText === "Continue",
  )

  h.setConfig({ models: ["ProviderA/model-a", "ProviderB/model-b", "ProviderC/model-c"] })

  h.started()
  h.failed(429, "rate limit exceeded")
  await tick()
  check("failure switches to head of chain", h.setModelCalls[0] === "ProviderA/model-a")
  check("resume prompt sent", h.promptCalls.length === 1 && h.promptCalls[0].text === "Continue")

  // The auto-resume starts a new execution on the model just selected.
  h.started()
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "second failure switches to next model",
    h.setModelCalls[1] === "ProviderB/model-b",
    JSON.stringify(h.setModelCalls),
  )

  const beforeRetry = h.setModelCalls.length
  h.retryScheduled("ses_test", "msg_same", { status: 500, message: "upstream connect error" })
  await tick()
  check("retry.scheduled for the same execution is deduped", h.setModelCalls.length === beforeRetry)

  const beforeIgnore = h.setModelCalls.length
  h.started()
  h.failed(undefined, "user aborted the tool call")
  await tick()
  check("unrelated error ignored", h.setModelCalls.length === beforeIgnore)

  /* --------------------- language-independent errors -------------------- */
  h.setRouted("ses_structural")
  h.setConfig({ models: ["Struct/model-a", "Struct/model-b"] })
  h.setComposerModel("Seed", "seed")

  h.started("ses_structural")
  const beforeChinese = h.setModelCalls.length
  h.failed(429, "模型当前繁忙，请稍后再试。", {}, "ses_structural")
  await tick()
  check(
    "a rate limit reported in Chinese still switches",
    h.setModelCalls[beforeChinese] === "Struct/model-a",
    JSON.stringify(h.setModelCalls),
  )

  h.setComposerModel("Seed", "seed")
  h.started("ses_structural")
  const beforeTypeOnly = h.setModelCalls.length
  h.failed(undefined, "Квота исчерпана", { type: "provider.quota" }, "ses_structural")
  await tick()
  check(
    "an error type without a status still switches",
    h.setModelCalls[beforeTypeOnly] === "Struct/model-a",
    JSON.stringify(h.setModelCalls),
  )

  const beforeBadRequest = h.setModelCalls.length
  h.failed(400, "invalid request body", {}, "ses_structural")
  await tick()
  check("a request-shape error does not switch or cool models", h.setModelCalls.length === beforeBadRequest)

  const beforeAbort = h.setModelCalls.length
  h.failed(undefined, "The operation was aborted", { type: "MessageAbortedError" }, "ses_structural")
  await tick()
  check("a user abort does not switch", h.setModelCalls.length === beforeAbort)

  /* --------------------------- background chat -------------------------- */
  h.ensureSession("ses_background")
  h.setConfig({ models: ["Back/back-a", "Back/back-b"], confirmModels: [] })
  h.selectModel("ses_background", "Back", "back-a")

  const beforeBackground = h.serverSwitches.length
  const composerBefore = h.setModelCalls.length
  h.started("ses_background")
  h.failed(undefined, "лимит", { type: "provider.rate-limit" }, "ses_background")
  await tick()
  check(
    "a failure in a background chat advances that chat",
    h.serverSwitches.slice(beforeBackground).includes("ses_background Back/back-b"),
    JSON.stringify(h.serverSwitches.slice(beforeBackground)),
  )
  check(
    "a background switch leaves the visible composer alone",
    h.setModelCalls.length === composerBefore,
    JSON.stringify(h.setModelCalls.slice(composerBefore)),
  )
  check("a background chat is resumed in place", h.promptCalls.at(-1)?.sessionID === "ses_background")

  h.setConfig({ models: ["Back/back-c", "Paid/model-p"], confirmModels: ["Paid/model-p"] })
  h.selectModel("ses_background", "Back", "back-c")
  const dialogsBefore = h.confirmCalls.length
  const switchesBeforePaid = h.serverSwitches.length
  h.started("ses_background")
  h.failed(undefined, "额度已用尽", { type: "provider.quota" }, "ses_background")
  await tick()
  check("a background chat does not open a paid-model dialog", h.confirmCalls.length === dialogsBefore)
  check("a background chat skips the paid model", h.serverSwitches.length === switchesBeforePaid)
  h.setConfig({ confirmModels: [] })

  /* ----------------------------- empty chain ----------------------------- */
  h.setConfig({ models: [] })
  const toastsBefore = h.toasts.length
  const beforeEmpty = h.setModelCalls.length
  h.started()
  h.failed(503, "service unavailable")
  await tick()
  check("empty chain does not switch", h.setModelCalls.length === beforeEmpty)
  check("empty chain notifies", h.toasts.length > toastsBefore, JSON.stringify(h.toasts.at(-1)))

  /* --------------------------- per-minute 403 ---------------------------- */
  h.setRouted("ses_per_minute")
  h.setConfig({ models: ["PerMinute/provider-a", "PerMinute/provider-b"] })
  h.setComposerModel("Seed", "seed")
  h.started("ses_per_minute")
  const beforePerMinute = h.setModelCalls.length
  h.failed(
    403,
    "This model is at its provider's per minute limit right now. Nothing is used up on your side. Try again in a minute.",
    {},
    "ses_per_minute",
  )
  await tick()
  check(
    "403 per-minute limit switches to the next model",
    h.setModelCalls[beforePerMinute] === "PerMinute/provider-a",
    JSON.stringify(h.setModelCalls),
  )

  /* --------------------- canonical model resolution ---------------------- */
  h.setCatalog([
    { providerId: "alpha", modelId: "team/model-one" },
    { providerId: "BetaRouter", modelId: "model-two" },
    { providerId: "BetaRouter", modelId: "model-three" },
    { providerId: "Gamma", modelId: "model-four" },
    { providerId: "Delta", modelId: "model-five" },
    { providerId: "Epsilon", modelId: "model-six" },
    { providerId: "Zeta", modelId: "model-seven" },
  ])
  h.setConfig({ models: ["Alpha/team/model-one", "Missing/model-x", "BetaRouter/model-two", "BetaRouter/model-three"] })
  h.setComposerModel("alpha", "team/model-one")

  const beforeCanonical = h.setModelCalls.length
  h.started()
  h.failed(402, "free_request_quota_exhausted")
  await tick()
  check(
    "case-insensitive entry resolves to canonical provider and skips unknown ones",
    h.setModelCalls[beforeCanonical] === "BetaRouter/model-two",
    JSON.stringify(h.setModelCalls),
  )

  const beforeNext = h.setModelCalls.length
  h.started()
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "next failure follows the chain after the resolved model",
    h.setModelCalls[beforeNext] === "BetaRouter/model-three",
    JSON.stringify(h.setModelCalls),
  )

  const beforeWrap = h.setModelCalls.length
  h.started()
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "models in cooldown are skipped after the chain wraps",
    h.setModelCalls.length === beforeWrap,
    JSON.stringify(h.setModelCalls),
  )

  h.setConfig({ models: ["Alpha/team/model-one", "BetaRouter/model-two", "BetaRouter/model-three"] })
  const beforeCooling = h.toasts.length
  h.started()
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "cooling-only exhaustion explains the cooldown",
    h.toasts.length > beforeCooling && h.toasts.at(-1)?.description === en.coolingBody,
    JSON.stringify(h.toasts.at(-1)),
  )

  h.setConfig({ models: ["Missing/model-x"] })
  const beforeUnresolved = h.toasts.length
  h.started()
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "unresolved entries are reported instead of silently ignored",
    h.toasts.length > beforeUnresolved && String(h.toasts.at(-1)?.description).includes("Missing/model-x"),
    JSON.stringify(h.toasts.at(-1)),
  )

  /* ------------------------------- timeout ------------------------------- */
  h.setRouted("ses_timeout")
  h.setConfig({
    models: ["Gamma/model-four", "Delta/model-five"],
    timeoutSeconds: "1",
    cooldownSeconds: "60",
    autoRetry: false,
  })
  h.setComposerModel("Gamma", "model-four")

  const beforeTimeout = h.setModelCalls.length
  h.started("ses_timeout")
  await sleep(1300)
  check(
    "first-token timeout switches to the next model",
    h.setModelCalls[beforeTimeout] === "Delta/model-five",
    JSON.stringify(h.setModelCalls),
  )

  const beforeBack = h.setModelCalls.length
  h.started("ses_timeout")
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "timed-out model is retried instead of being cooled",
    h.setModelCalls[beforeBack] === "Gamma/model-four",
    JSON.stringify(h.setModelCalls),
  )

  /* -------------------------- manual model pick -------------------------- */
  h.setRouted("ses_manual")
  const beforeManual = h.setModelCalls.length
  h.started("ses_manual")
  h.selectModel("ses_manual", "Delta", "model-five")
  await sleep(1200)
  check(
    "manual model change cancels the watchdog",
    h.setModelCalls.length === beforeManual,
    JSON.stringify(h.setModelCalls),
  )

  /* --------------------------- stale failures ---------------------------- */
  h.setRouted("ses_stale")
  h.setConfig({ models: ["Epsilon/model-six", "Zeta/model-seven"], cooldownSeconds: "0" })
  h.setComposerModel("Epsilon", "model-six")
  h.started("ses_stale")
  const beforeFirstSwitch = h.setModelCalls.length
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "first failure of the execution switches",
    h.setModelCalls[beforeFirstSwitch] === "Zeta/model-seven",
    JSON.stringify(h.setModelCalls),
  )
  const beforeStale = h.setModelCalls.length
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "stale failure after a switch does not switch again",
    h.setModelCalls.length === beforeStale,
    JSON.stringify(h.setModelCalls),
  )

  /* ------------------------- scheduled retries --------------------------- */
  h.setRouted("ses_retry")
  h.setComposerModel("Epsilon", "model-six")
  h.started("ses_retry")
  const beforeRetrySwitch = h.setModelCalls.length
  h.retryScheduled("ses_retry", "msg_a")
  await tick()
  check(
    "retry.scheduled switches once",
    h.setModelCalls[beforeRetrySwitch] === "Zeta/model-seven",
    JSON.stringify(h.setModelCalls),
  )

  h.started("ses_retry")
  const beforeLateRetry = h.setModelCalls.length
  h.retryScheduled("ses_retry", "msg_a")
  await tick()
  check(
    "late retry for the old execution is ignored",
    h.setModelCalls.length === beforeLateRetry,
    JSON.stringify(h.setModelCalls),
  )

  const beforeNewRetry = h.setModelCalls.length
  h.retryScheduled("ses_retry", "msg_b")
  await tick()
  check(
    "a retry from the new execution still switches",
    h.setModelCalls[beforeNewRetry] === "Epsilon/model-six",
    JSON.stringify(h.setModelCalls),
  )

  /* ---------------------------- retryAfterMs ----------------------------- */
  h.setRouted("ses_retry_after")
  h.setConfig({ models: ["Epsilon/model-six", "Zeta/model-seven"], cooldownSeconds: "0" })
  h.setComposerModel("Epsilon", "model-six")
  h.started("ses_retry_after")
  const beforeRetryAfterSwitch = h.setModelCalls.length
  h.failed(429, "rate limit exceeded", { retryAfterMs: 3_600_000 })
  await tick()
  check(
    "retryAfterMs failure switches to the next model",
    h.setModelCalls[beforeRetryAfterSwitch] === "Zeta/model-seven",
    JSON.stringify(h.setModelCalls),
  )
  const beforeRetryAfter = h.setModelCalls.length
  h.started("ses_retry_after")
  h.failed(500, "upstream connect error")
  await tick()
  check(
    "retryAfterMs extends the cooldown beyond the configured seconds",
    h.setModelCalls.length === beforeRetryAfter,
    JSON.stringify(h.setModelCalls),
  )

  /* ------------------------- paid model confirmation --------------------- */
  h.addCatalog([
    { providerId: "Omega", modelId: "model-free-a" },
    { providerId: "Omega", modelId: "model-paid" },
    { providerId: "Omega", modelId: "model-free-b" },
  ])
  h.setConfig({ cooldownSeconds: "0", timeoutSeconds: "0", autoRetry: true, maxAttempts: "10" })

  h.setRouted("ses_confirm_yes")
  h.setConfig({ models: ["Omega/model-free-a", "Omega/model-paid"], confirmModels: ["Omega/model-paid"] })
  h.setComposerModel("Delta", "model-five")
  h.confirmCalls.length = 0
  h.setConfirmAnswer(true)
  const yesInterrupts = h.interruptCalls

  h.started("ses_confirm_yes")
  let beforeConfirm = h.setModelCalls.length
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "an unmarked target switches without confirmation",
    h.setModelCalls[beforeConfirm] === "Omega/model-free-a" && h.confirmCalls.length === 0,
    JSON.stringify({ calls: h.setModelCalls, confirms: h.confirmCalls.length }),
  )

  beforeConfirm = h.setModelCalls.length
  const yesPrompts = h.promptCalls.length
  h.started("ses_confirm_yes")
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "confirming a marked paid model switches and resumes",
    h.setModelCalls[beforeConfirm] === "Omega/model-paid" &&
      h.confirmCalls.length === 1 &&
      h.promptCalls.length === yesPrompts + 1 &&
      h.interruptCalls > yesInterrupts,
    JSON.stringify({ calls: h.setModelCalls, confirms: h.confirmCalls.length, prompts: h.promptCalls.length }),
  )
  check(
    "the confirmation names both models and the reason",
    h.confirmCalls[0]?.title === en.confirmTitle &&
      String(h.confirmCalls[0]?.body).includes("Omega/model-free-a") &&
      String(h.confirmCalls[0]?.body).includes("Omega/model-paid") &&
      String(h.confirmCalls[0]?.body).includes("HTTP 429"),
    JSON.stringify(h.confirmCalls[0]),
  )

  // Declining keeps looking for an unmarked (free) model.
  h.setRouted("ses_confirm_decline_free")
  h.setConfig({ models: ["Omega/model-free-a", "Omega/model-paid", "Omega/model-free-b"], confirmModels: ["Omega/model-paid"] })
  h.setComposerModel("Delta", "model-five")
  h.confirmCalls.length = 0
  h.setConfirmAnswer(false)

  h.started("ses_confirm_decline_free")
  h.failed(429, "rate limit exceeded")
  await tick()
  const beforeDecline = h.setModelCalls.length
  h.started("ses_confirm_decline_free")
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "declining a paid model continues to the next free model",
    h.setModelCalls[beforeDecline] === "Omega/model-free-b" &&
      h.confirmCalls.length === 1 &&
      !h.setModelCalls.slice(beforeDecline).includes("Omega/model-paid"),
    JSON.stringify({ calls: h.setModelCalls, confirms: h.confirmCalls.length }),
  )

  // Declining once skips the rest of the marked models in the same attempt, and
  // the execution stays stopped against late failures and retries.
  h.setRouted("ses_confirm_decline_all")
  h.setConfig({ models: ["Omega/model-free-a", "Omega/model-paid"], confirmModels: ["Omega/model-free-a", "Omega/model-paid"] })
  h.setComposerModel("Delta", "model-five")
  h.confirmCalls.length = 0
  h.setConfirmAnswer(false)
  const allBefore = h.setModelCalls.length
  const allToasts = h.toasts.length

  h.started("ses_confirm_decline_all")
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "declining skips every remaining marked model after one prompt",
    h.setModelCalls.length === allBefore && h.confirmCalls.length === 1,
    JSON.stringify({ calls: h.setModelCalls, confirms: h.confirmCalls.length }),
  )
  check(
    "declining explains that paid models were skipped",
    h.toasts.length > allToasts && h.toasts.at(-1)?.description === en.declinedBody,
    JSON.stringify(h.toasts.at(-1)),
  )

  const stoppedBefore = h.setModelCalls.length
  h.failed(429, "rate limit exceeded")
  await tick()
  check("a late failure after declining does not switch", h.setModelCalls.length === stoppedBefore)
  h.retryScheduled("ses_confirm_decline_all", "msg_declined")
  await tick()
  check("a retry after declining does not switch", h.setModelCalls.length === stoppedBefore)

  // An app build without a confirm dialog must never spend silently: marked
  // models are skipped, free ones still work.
  h.setRouted("ses_confirm_unavailable")
  h.setConfig({ models: ["Omega/model-free-a", "Omega/model-paid"], confirmModels: ["Omega/model-free-a"] })
  h.setComposerModel("Delta", "model-five")
  h.confirmCalls.length = 0
  h.setConfirmAvailable(false)
  const unavailableBefore = h.setModelCalls.length

  h.started("ses_confirm_unavailable")
  h.failed(429, "rate limit exceeded")
  await tick()
  h.setConfirmAvailable(true)
  h.setConfirmAnswer(true)
  check(
    "without a confirm dialog, marked models are skipped and free ones still switch",
    h.setModelCalls[unavailableBefore] === "Omega/model-paid" &&
      h.toasts.at(-1)?.description ===
        en.switchedBody.replace("{{model}}", "Omega/model-paid").replace("{{reason}}", "HTTP 429"),
    JSON.stringify({ calls: h.setModelCalls, toasts: h.toasts.at(-1) }),
  )

  /* ------------------------------ disabled ------------------------------- */
  h.setRouted("ses_disabled")
  h.setConfig({ enabled: false, models: ["Omega/model-free-a", "Omega/model-free-b"] })
  h.setComposerModel("Delta", "model-five")
  const disabledBefore = h.setModelCalls.length
  const disabledToasts = h.toasts.length
  h.started("ses_disabled")
  h.failed(429, "rate limit exceeded")
  await tick()
  check(
    "disabled fallback ignores failures",
    h.setModelCalls.length === disabledBefore && h.toasts.length === disabledToasts,
  )

  h.dispose()
}
