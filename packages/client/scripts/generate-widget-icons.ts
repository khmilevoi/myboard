import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium, type Browser } from '@playwright/test'
import * as lucide from 'lucide-react'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { oklchToHex } from '../src/shared/app-env/oklch'
import { ACCENT_C, ACCENT_L, APP_ENVS, type AppEnvName } from '../src/shared/app-env/registry'
import { WIDGET_ICON_FILES, widgetIconDir } from '../src/shared/app-env/widget-icons'

/**
 * The home-screen icons of a widget installed as an app of its own (prototype,
 * src/app/model/app-route.ts): the environment's accent behind the widget's own
 * catalog glyph, in the same shapes as the board's pwa-icon.svg (rounded, rx=112)
 * and pwa-icon-maskable.svg (full bleed, glyph inside the 40% safe circle).
 *
 * Run by hand with `pnpm icons:generate` like generate-env-icons.ts; the output
 * under public/widget-icons/ is committed, and widget-icons.test.ts fails when a
 * widget or an environment has no icons yet.
 */

const clientRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const widgetsRoot = resolve(clientRoot, '../widgets')
const outRoot = resolve(clientRoot, 'public', 'widget-icons')

type IconProps = { color: string; size: number; strokeWidth: number }

/** `icon: 'Pill'` in each widget's client.ts, the same field the catalog codegen reads. */
async function readWidgetIcons(): Promise<{ id: string; icon: string }[]> {
  const result: { id: string; icon: string }[] = []
  for (const entry of await readdir(widgetsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const source = await readFile(resolve(widgetsRoot, entry.name, 'client.ts'), 'utf8').catch(
      () => null,
    )
    const icon = source?.match(/\bicon:\s*['"]([A-Za-z0-9]+)['"]/)?.[1]
    if (icon) result.push({ id: entry.name, icon })
  }
  return result
}

function glyph(name: string, box: number, x: number, y: number): string {
  const Icon = (lucide as unknown as Record<string, ComponentType<IconProps>>)[name]
  if (!Icon) throw new Error(`lucide-react has no icon named ${name}`)
  const markup = renderToStaticMarkup(
    createElement(Icon, { color: 'white', size: box, strokeWidth: 2 }),
  )
  return markup.replace('<svg ', `<svg x="${x}" y="${y}" `)
}

function iconSvg(name: string, hex: string, maskable: boolean): string {
  const background = maskable
    ? `<rect width="512" height="512" fill="${hex}"/>`
    : `<rect width="512" height="512" rx="112" fill="${hex}"/>`
  const box = maskable ? 240 : 288
  const offset = (512 - box) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${background}${glyph(name, box, offset, offset)}</svg>`
}

async function rasterise(browser: Browser, svg: string, size: number): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  const dataUri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
  await page.setContent(
    `<!doctype html><html><head><style>
       html,body{margin:0;padding:0;background:transparent}
       img{display:block;width:${size}px;height:${size}px}
     </style></head><body><img src="${dataUri}"></body></html>`,
    { waitUntil: 'load' },
  )
  const png = await page.screenshot({ omitBackground: true, type: 'png' })
  await page.close()
  return png
}

const SIZES: Record<(typeof WIDGET_ICON_FILES)[number], { size: number; maskable: boolean }> = {
  'pwa-icon-192.png': { size: 192, maskable: false },
  'pwa-icon.png': { size: 512, maskable: false },
  'pwa-icon-maskable.png': { size: 512, maskable: true },
}

async function main(): Promise<void> {
  const widgets = await readWidgetIcons()
  await rm(outRoot, { recursive: true, force: true })
  const browser = await chromium.launch()
  try {
    for (const env of Object.keys(APP_ENVS) as AppEnvName[]) {
      const hex = oklchToHex(ACCENT_L, ACCENT_C, APP_ENVS[env].hue)
      for (const { id, icon } of widgets) {
        const dir = resolve(clientRoot, 'public', `.${widgetIconDir(env, id)}`)
        await mkdir(dir, { recursive: true })
        for (const file of WIDGET_ICON_FILES) {
          const { size, maskable } = SIZES[file]
          await writeFile(
            resolve(dir, file),
            await rasterise(browser, iconSvg(icon, hex, maskable), size),
          )
        }
      }
      console.log(`${env.padEnd(10)} ${hex}  ${widgets.length} widgets`)
    }
  } finally {
    await browser.close()
  }
  console.log('\nCommit public/widget-icons/** together with the change that needed it.')
}

await main()
