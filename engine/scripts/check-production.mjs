// Opt-in: opens the darkroom on a running Immich (the production build its server image serves) and
// fails unless the preview develops on WebGPU within 60 s, with no input. The engine specs run
// against Vite's dev server and a mocked API; this runs against the real thing, after a deploy.
//
//   node engine/scripts/check-production.mjs --asset ID [--base URL] [--browser chromium|firefox]
//
// The credentials come on stdin as JSON ({ "email", "password" }), so they are never on the command
// line or printed: `ssh host cat admin.json | node engine/scripts/check-production.mjs --asset ...`.
// --base defaults to http://127.0.0.1:2283 (an ssh tunnel to the server). Chromium, the default, is
// launched with the WebGPU flags (engine/README.md); Firefox runs headed, as headless Firefox offers
// no adapter on macOS. It prints the page's engine lines and the preview's backend as they change.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const engine = join(import.meta.dirname, '..')
const { chromium, firefox } = await import(
  pathToFileURL(join(engine, '..', 'web', 'node_modules', 'playwright', 'index.mjs')).href
)

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? fallback : args[at + 1]
}
const base = option('base', 'http://127.0.0.1:2283').replace(/\/$/, '')
const browserName = option('browser', 'chromium')
const asset = option('asset', null)
const LIMIT_MS = 60_000
if (!asset || !['chromium', 'firefox'].includes(browserName)) {
  console.error('usage: node engine/scripts/check-production.mjs --asset ID [--base URL] [--browser chromium|firefox]')
  process.exit(2)
}

const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
let credentials
try {
  credentials = JSON.parse(Buffer.concat(chunks).toString('utf8'))
} catch {
  console.error('The credentials on stdin are not JSON ({ "email", "password" }).')
  process.exit(2)
}
const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: credentials.email, password: credentials.password }),
})
if (!login.ok) {
  console.error(`Could not sign in at ${base}: ${login.status}`)
  process.exit(1)
}
const { accessToken } = await login.json()

const browser =
  browserName === 'firefox'
    ? await firefox.launch({ headless: false })
    : await chromium.launch({ args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu'] })
let passed = false
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addCookies([
    { name: 'immich_access_token', value: accessToken, url: base },
    { name: 'immich_is_authenticated', value: 'true', url: base },
    { name: 'immich_auth_type', value: 'password', url: base },
  ])
  const page = await context.newPage()
  const started = Date.now()
  const at = () => `${((Date.now() - started) / 1000).toFixed(1)} s`
  page.on('console', (message) => {
    if (message.text().startsWith('[engine]') || message.text().startsWith('[darkroom]'))
      console.log(`${at()}  ${message.text()}`)
  })
  page.on('pageerror', (error) => console.log(`${at()}  page error: ${error.message}`))

  await page.goto(`${base}/photos/${asset}`)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.keyboard.press('e')
  const opened = Date.now()
  const preview = page.getByTestId('darkroom-preview')
  let last = ''
  while (Date.now() - opened < LIMIT_MS) {
    const state = await preview
      .evaluate((element) => `${element.getAttribute('data-engine')} on ${element.getAttribute('data-backend') ?? 'nothing yet'}`)
      .catch(() => 'not open')
    if (state !== last) console.log(`${at()}  preview ${state}`)
    last = state
    if (state.endsWith('on webgpu')) {
      passed = true
      break
    }
    await page.waitForTimeout(1000)
  }
  console.log(
    passed
      ? `PASS: the preview develops on WebGPU ${((Date.now() - opened) / 1000).toFixed(1)} s after the darkroom opened (${browserName}).`
      : `FAIL: the preview did not develop on WebGPU within ${LIMIT_MS / 1000} s of the darkroom opening (${browserName}); last: ${last}.`,
  )
} finally {
  await browser.close()
}
process.exit(passed ? 0 : 1)
