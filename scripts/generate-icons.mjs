/**
 * Generates Shuttlr PWA icons (PNG) + favicon.svg from one vector source,
 * so the mark stays identical everywhere. Run: npm run icons
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'public/icons')
mkdirSync(outDir, { recursive: true })

const BRAND = '#F7B500'
const INK = '#111111'

/** Bus glyph in a 48×48 coordinate space (matches src Mark component). */
function glyph() {
  return `
    <path d="M14 11.5c0-1.93 1.57-3.5 3.5-3.5h13c1.93 0 3.5 1.57 3.5 3.5v19c0 1.38-1.12 2.5-2.5 2.5h-15c-1.38 0-2.5-1.12-2.5-2.5v-19Z" fill="${INK}"/>
    <path d="M17.5 12.5c0-.83.67-1.5 1.5-1.5h10c.83 0 1.5.67 1.5 1.5v7.5h-13v-7.5Z" fill="${BRAND}"/>
    <rect x="17.5" y="25" width="5" height="2.6" rx="1.3" fill="${BRAND}"/>
    <rect x="25.5" y="25" width="5" height="2.6" rx="1.3" fill="${BRAND}"/>
    <circle cx="18.5" cy="34.5" r="3.4" fill="${INK}"/>
    <circle cx="29.5" cy="34.5" r="3.4" fill="${INK}"/>
    <circle cx="18.5" cy="34.5" r="1.35" fill="${BRAND}"/>
    <circle cx="29.5" cy="34.5" r="1.35" fill="${BRAND}"/>`
}

/**
 * @param {'rounded'|'maskable'} style
 * maskable = full-bleed brand square, glyph inside the 80% safe zone.
 */
function iconSvg(style) {
  if (style === 'maskable') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
      <rect width="48" height="48" fill="${BRAND}"/>
      <g transform="translate(24 24.5) scale(0.64) translate(-24 -23)">${glyph()}</g>
    </svg>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
    <rect width="48" height="48" rx="13" fill="${BRAND}"/>
    ${glyph()}
  </svg>`
}

function png(svg, width, file) {
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } })
  writeFileSync(file, resvg.render().asPng())
  console.log('wrote', file)
}

png(iconSvg('rounded'), 192, resolve(outDir, 'icon-192.png'))
png(iconSvg('rounded'), 512, resolve(outDir, 'icon-512.png'))
png(iconSvg('maskable'), 512, resolve(outDir, 'maskable-512.png'))
png(iconSvg('maskable'), 180, resolve(outDir, 'apple-touch-icon.png'))
png(iconSvg('maskable'), 48, resolve(outDir, 'favicon-48.png'))

const favicon = iconSvg('rounded').replace(
  '<svg xmlns=',
  '<svg xmlns=',
)
writeFileSync(resolve(root, 'public/favicon.svg'), favicon)
console.log('wrote public/favicon.svg')
