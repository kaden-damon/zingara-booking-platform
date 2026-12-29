import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['src/main.js'],
  outdir: 'dist',
  format: 'esm',
  splitting: true,
  bundle: true,
  minify: true,
  target: 'es2022',
  logLevel: 'info',
  legalComments: 'eof',
})
for (const [from, to] of [
  ['src/index.html', 'index.html'],
  ['src/style.css', 'style.css'],
  ['src/OfficialZ.svg', 'zingara.svg'],
  ['src/MarkBlack.png', 'MarkBlack.png'],
  ['../public/brand/zingara-activator.svg', 'crest.svg'],
  ['../src/app/fonts/EBGaramond-Medium.ttf', 'garamond.ttf'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2'],
])
  await copyFile(from, 'dist/' + to)
