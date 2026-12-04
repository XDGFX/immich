#!/usr/bin/env node
// Fotufilm's own WebGPU-versus-CPU gate (engine/fotufilm/tools/test-webgpu-quality.mjs and
// web/test/quality.html: every case within web/test/quality/metrics.js's acceptsImage, i.e. at most
// one 8-bit level), run with Playwright's own Chromium and WebGPU switched on rather than with
// Google Chrome. Needs engine/scripts/build-wasm.sh to have run.
//
//   node engine/scripts/test-webgpu-gate.mjs [--stocks all|a,b,c] [--headed] [--report FILE]
//
// Exits 2, saying what was tried, when the browser offers no WebGPU adapter.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const web = join(engine, 'fotufilm', 'web')
const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const stocks = option('--stocks', 'all')
const report = option('--report')
const headed = args.includes('--headed')
const port = 5199
// What Chromium needs for WebGPU outside Chrome's default configuration.
const switches = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu']

if (!existsSync(join(web, 'public', 'fotufilm-webgpu.wasm')) || !existsSync(join(web, 'node_modules'))) {
  console.error('The browser engine is not built. Run engine/scripts/build-wasm.sh first.')
  process.exit(1)
}

const vite = spawn(join(web, 'node_modules', '.bin', 'vite'), ['--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: web,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const stop = () => vite.kill()
process.on('exit', stop)
await new Promise((ready, failed) => {
  vite.stdout.on('data', (chunk) => String(chunk).includes('Local') && ready())
  vite.on('exit', (code) => failed(new Error(`vite exited ${code}`)))
})

const { chromium } = await import(pathToFileURL(join(web, 'node_modules', 'playwright', 'index.mjs')).href)
const browser = await chromium.launch({ headless: !headed, args: switches })
try {
  const page = await browser.newPage()
  page.on('console', (message) => message.type() === 'error' && console.error(message.text()))
  await page.goto(`http://127.0.0.1:${port}/test/quality.html?stocks=${stocks}`)
  const adapter = await page.evaluate(async () => {
    const found = await navigator.gpu?.requestAdapter()
    return found ? `${found.info?.vendor ?? ''} ${found.info?.architecture ?? ''}`.trim() || 'unnamed' : null
  })
  if (!adapter) {
    console.error(
      `No WebGPU adapter in Playwright's Chromium ${browser.version()} (${headed ? 'headed' : 'headless'}, ${switches.join(' ')}).`,
    )
    process.exitCode = 2
  } else {
    console.log(`WebGPU adapter: ${adapter}; Chromium ${browser.version()}, ${headed ? 'headed' : 'headless'}`)
    await page.waitForFunction(() => /WebGPU quality — (PASS|FAIL|ERROR)/.test(document.title), null, {
      timeout: 1_800_000,
    })
    const result = JSON.parse(await page.locator('#report').textContent())
    if (report) await writeFile(report, JSON.stringify(result, null, 2) + '\n')
    console.log(await page.title())
    console.log(`${result.results?.length ?? 0} cases, ${result.results?.filter((row) => !row.pass).length ?? 0} failed`)
    for (const row of result.results || []) if (!row.pass) console.log(JSON.stringify(row))
    if (result.error) console.error(result.error)
    if (!result.results?.length || result.results.some((row) => !row.pass)) process.exitCode = 1
  }
} finally {
  await browser.close()
  stop()
}
