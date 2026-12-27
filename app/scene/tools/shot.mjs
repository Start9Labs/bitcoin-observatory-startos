#!/usr/bin/env node
// Screenshots a page in headless Chromium with software WebGL.
//
//   node tools/shot.mjs <url> <out.png> [--wait 4000] [--size 1600x900] [--dpr 1] [--eval "<js run in the page before the wait>"]
//       [--cookie name=value]  sets a cookie for the page's origin
//       [--insecure]           accepts an untrusted HTTPS certificate

process.env.PLAYWRIGHT_BROWSERS_PATH = '0'
const { chromium } = await import('playwright')

const [url, out, ...rest] = process.argv.slice(2)
const option = (name, fallback) => {
  const i = rest.indexOf(`--${name}`)
  return i === -1 ? fallback : rest[i + 1]
}
if (!url || !out) {
  console.error('usage: shot.mjs <url> <out.png> [--wait ms] [--size WxH] [--dpr n] [--eval js] [--cookie name=value] [--insecure]')
  process.exit(2)
}
const [width, height] = option('size', '1600x900').split('x').map(Number)

const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: Number(option('dpr', '1')),
  ignoreHTTPSErrors: rest.includes('--insecure'),
})
const cookie = option('cookie', null)
if (cookie) {
  const [, name, value] = cookie.match(/^([^=]+)=(.*)$/)
  await page.context().addCookies([{ name, value, url: new URL(url).origin }])
}
page.on('console', (m) => console.log(`[${m.type()}] ${m.text()}`))
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`))
await page.goto(url)
const script = option('eval', null)
if (script) await page.evaluate(script)
await page.waitForTimeout(Number(option('wait', '4000')))
await page.screenshot({ path: out })
await browser.close()
