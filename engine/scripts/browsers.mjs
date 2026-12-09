// How every script and spec here launches a browser with a real GPU, without a window on the screen.
// Chromium runs headless: it keeps the GPU's WebGPU adapter. Headless Firefox offers no WebGPU
// adapter, so Firefox runs headed; on macOS from a copy of Playwright's Firefox (outside the
// repository, made on first use) whose startup script moves each window off-screen, and the app
// that had focus gets it back once the browser is up. `video` (a recording needs a window) runs
// Chromium headed too, off-screen.
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const CHROMIUM_ARGS = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu']
const OFF_SCREEN = ['--window-position=-32000,-32000', '--window-size=1728,1117']
const MARK = '// Immich fork test runs: every browser window opens off-screen (2).'
const MOVE_WINDOWS = `
${MARK}
try {
  Services.obs.addObserver((win) => {
    win.addEventListener('load', () => { try { win.moveTo(-32000, -32000) } catch (e) {} }, { once: true })
  }, 'domwindowopened')
  Services.obs.addObserver((win) => { try { win.moveTo(-32000, -32000) } catch (e) {} }, 'browser-delayed-startup-finished')
} catch (e) {}
`

/** Playwright launch options for `name` ('chromium' | 'firefox' | 'webkit'). */
export function launchOptions(name, { video = false, firefox = null } = {}) {
  if (name === 'chromium')
    return video ? { headless: false, args: [...CHROMIUM_ARGS, ...OFF_SCREEN] } : { headless: true, args: CHROMIUM_ARGS }
  if (name === 'firefox') {
    const executablePath = firefox && process.platform === 'darwin' ? quietFirefox(firefox.executablePath()) : undefined
    return { headless: false, ...(executablePath ? { executablePath } : {}) }
  }
  return { headless: true }
}

/**
 * Launches `type` (Playwright's chromium, firefox or webkit) by launchOptions, merged with `extra`,
 * and hands focus back to the app that had it when the browser had to open a window.
 */
export async function launch(type, { video = false, ...extra } = {}) {
  const name = type.name()
  const options = launchOptions(name, { video, firefox: name === 'firefox' ? type : null })
  const previous = options.headless ? null : frontApp()
  const browser = await type.launch({ ...options, ...extra, args: [...(options.args ?? []), ...(extra.args ?? [])] })
  if (previous) giveFocusBack(previous)
  return browser
}

/** The copy of Playwright's Firefox at `executable` whose windows open off-screen (made once per Firefox build). */
export function quietFirefox(executable) {
  const app = executable.slice(0, executable.indexOf('.app/') + 4)
  const build = dirname(dirname(app)).split('/').pop()
  const copy = join(process.env.IMMICH_QUIET_FIREFOX ?? join(homedir(), '.cache/immich-quiet-firefox'), build, app.split('/').pop())
  const cfg = join(copy, 'Contents/Resources/playwright.cfg')
  if (!existsSync(cfg) || !readFileSync(cfg, 'utf8').includes(MARK)) {
    cpSync(app, copy, { recursive: true, force: true })
    appendFileSync(cfg, MOVE_WINDOWS)
    execFileSync('codesign', ['--force', '--deep', '-s', '-', copy], { stdio: 'ignore' })
  }
  return join(copy, executable.slice(app.length + 1))
}

function frontApp() {
  if (process.platform !== 'darwin') return null
  try {
    const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim()
    return /"CFBundleIdentifier"="([^"]+)"/.exec(execFileSync('lsappinfo', ['info', '-only', 'bundleid', asn], { encoding: 'utf8' }))?.[1] ?? null
  } catch {
    return null
  }
}

function giveFocusBack(bundleId) {
  try {
    execFileSync('open', ['-b', bundleId], { stdio: 'ignore' })
  } catch {}
}
