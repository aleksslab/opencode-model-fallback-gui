import {
  createHarness,
  en,
  ru,
  manifest,
  pkg,
  tick,
  sleep,
  findByKey,
  findAll,
  textOf,
  walk,
} from "./harness.mjs"
import { runEngine } from "./engine.mjs"
import { runUi } from "./ui.mjs"

let failures = 0
const check = (label, condition, extra = "") => {
  console.log(`${condition ? "PASS" : "FAIL"}: ${label}${condition ? "" : ` ${extra}`}`)
  if (!condition) failures++
}

const context = {
  check,
  createHarness,
  tick,
  sleep,
  en,
  ru,
  manifest,
  pkg,
  findByKey,
  findAll,
  textOf,
  walk,
}

try {
  await runEngine(context)
  await runUi(context)
} catch (cause) {
  failures++
  console.error("FAIL: test run threw", cause)
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
