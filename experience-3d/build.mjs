import { build } from 'esbuild'
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises'

import { resolve } from 'node:path'

const guest = process.argv.includes('--guest')
const outdir = guest ? '../v2/public/tent' : 'dist'
await mkdir(outdir, { recursive: true })
await build({
  entryPoints: ['src/main.js'],
  outdir,
  // Resolve a single offer provider. The embedded bundle excludes demo data.
  plugins: guest ? [{
    name: 'guest-offers',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/tickets\.js$/ }, () => ({ path: resolve('src/platform.js') }))
    },
  }] : [],
  format: 'esm',
  splitting: true,
  bundle: true,
  minify: true,
  target: 'es2022',
  logLevel: 'info',
  legalComments: 'eof',
})
for (const [from, to] of [
  ['src/style.css', 'style.css'],
  ['src/OfficialZ.svg', 'zingara.svg'],
  ['src/MarkBlack.png', 'MarkBlack.png'],
  ['../public/brand/zingara-activator.svg', 'crest.svg'],
  ['../src/app/fonts/EBGaramond-Medium.ttf', 'garamond.ttf'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2'],
])
  await copyFile(from, outdir + '/' + to)

let html = await readFile('src/index.html', 'utf8')
if (guest) {
  html = html.replace('<body>', '<body class="hosted">')
    .replace('<div class="tools">', '<div class="tools"><button id="returnSeats" aria-label="Back to seats" title="Back to seats" data-icon="close"></button>')
    .replace('</strong> tickets left', '</strong>')
    .replace(/Explore a zone on the plan[^<]+/, 'Choose a seating zone to continue with your show. Back to seats keeps your current choices. Tables are illustrative.')
}
await writeFile(outdir + '/index.html', html)
