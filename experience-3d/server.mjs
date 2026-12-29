// Independent loopback preview. No app server, credentials, writable endpoints or proxy.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}
const port = Number(process.argv[2] || 4280)
createServer(async (req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url.slice(1)
  const type = types[extname(file)]
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
  if (!type || !/^[a-zA-Z0-9-]+\.[a-z0-9]+$/.test(file)) return res.writeHead(404).end()
  try {
    const bytes = await readFile(new URL('./dist/' + file, import.meta.url))
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': bytes.length,
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  } catch {
    res.writeHead(404).end()
  }
}).listen(port, '127.0.0.1', () => console.log('Zingara · http://127.0.0.1:' + port + '/'))
