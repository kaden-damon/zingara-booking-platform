// Offline export only. The viewer ships the fixture and never imports Floor Studio.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [directory, mode, ...extra] = process.argv.slice(2)
if (!directory || (mode && mode !== '--check') || extra.length) {
  throw new Error('Usage: node scripts/reference.mjs /path/to/public/floor-studio [--check]')
}

const source = (name) => pathToFileURL(resolve(directory, name))
const drawing = new URL('../../public/brand/final_venue_floorplan.svg', import.meta.url)
const fixture = new URL('../src/floor.json', import.meta.url)

// Review any source change before executing the editor modules or replacing the fixture.
for (const [file, expected] of [
  [drawing, '313aaa381460d42451d97fb1e90d15606a3e2ac2b36270795411165895c5f305'],
  [source('architecture.js'), 'd7734668a36e2658de666fb79b571bdba8cdad7f8777174460888320a06fcfda'],
  [source('default-layout.js'), '254db3958461dc159562d59520ba43cab9fc7958e768d9b5126c77ddd4d2909f'],
  [source('model.js'), 'bb391402a7f8532be9304af55011c042d1abb26a7d861c1b9634571ec6b29c61'],
]) {
  const actual = createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
  if (actual !== expected) throw new Error(`Unrecognised reference ${file.pathname} (${actual})`)
}

const { architectureGeometry } = await import(source('architecture.js'))
const { default: layout } = await import(source('default-layout.js'))
const { socket } = await import(source('model.js'))

const zones = layout.zones.map(({ id, name }) => ({ id, name }))
const tables = layout.tables.map((table) => {
  const { number, type, zone, x, y, w, h, rotation } = table
  // socket applies rotation and translation. Keep drawn slots only, in their original order.
  const chairs = table.seats.map((slot) => socket(table, slot))
  return { number, type, zone, x, y, w, h, rotation, chairs }
})

const pretty = (value) => JSON.stringify(value, null, 2).replaceAll('\n', '\n  ')
const output = `{
  "architecture": ${pretty(architectureGeometry())},
  "zones": ${pretty(zones)},
  "tables": [
    ${tables.map((table) => JSON.stringify(table)).join(',\n    ')}
  ]
}
`

if (mode === '--check') {
  if ((await readFile(fixture, 'utf8')) !== output) throw new Error('Fixture differs from Floor Studio')
} else {
  await writeFile(fixture, output)
}
console.log(
  `${mode ? 'Verified' : 'Exported'} ${tables.length} tables, ${tables.flatMap((t) => t.chairs).length} chairs`,
)
