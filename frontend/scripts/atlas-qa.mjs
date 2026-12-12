// Visual QA of the built atlas: serves dist/ under a project prefix (like atlas-test.mjs) and saves screenshots.
// node scripts/atlas-qa.mjs <out-dir> [offline] -- '<path>|<name>|<wait ms>|<width>x<height>' ...
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const [out = '../data/cache/context/screens/qa', ...rest] = process.argv.slice(2)
const offline = rest[0] === 'offline'
const shots = rest.filter((a) => a.includes('|'))
const url = 'https://offline.invalid/fireline-atlas/'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHANNEL || 'chrome',
  args: ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])],
})
for (const spec of shots) {
  const [path, name, wait = '6000', size = '1440x900', script = ''] = spec.split('|')
  const [width, height] = size.split('x').map(Number)
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', deviceScaleFactor: 1 })
  await page.route('**/*', async (route) => {
    const u = route.request().url()
    if (u.startsWith(url)) {
      const file = resolve('dist', new URL(u).pathname.slice(new URL(url).pathname.length) || 'index.html')
      if (!file.startsWith(resolve('dist') + sep)) return route.abort()
      return route.fulfill({ path: file }).catch(() => route.abort())
    }
    if (offline && !u.startsWith('data:') && !u.startsWith('blob:')) return route.abort()
    return route.continue()
  })
  const logs = []
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && logs.push(m.type() + ': ' + m.text().slice(0, 300)))
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message))
  const t0 = Date.now()
  await page.goto(url + path)
  await page.waitForTimeout(Number(wait))
  if (script) {
    for (const step of script.split(';;')) {
      const [kind, arg, arg2] = step.split('::')
      if (kind === 'click') await page.locator(arg).first().click({ timeout: 15000 })
      if (kind === 'text') await page.getByText(arg, { exact: false }).first().click({ timeout: 15000 })
      if (kind === 'wait') await page.waitForTimeout(Number(arg))
      if (kind === 'eval') console.log(name, 'eval:', JSON.stringify(await page.evaluate(arg)))
      if (kind === 'key') await page.keyboard.press(arg)
      if (kind === 'fill') await page.locator(arg).first().fill(arg2)
      if (kind === 'shot') await page.screenshot({ path: `${out}/${name}-${arg}.jpg`, quality: 85 })
    }
  }
  await page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
  console.log(name, `${Date.now() - t0} ms`, logs.length ? logs.slice(0, 8) : 'clean')
  await page.close()
}
await browser.close()
