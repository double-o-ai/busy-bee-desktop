// A stand-in Busy Bee for the desktop app's e2e run: a few pages, one slow one.
import http from 'node:http'

const port = Number(process.argv[2] || 3977)
const logo =
  "data:image/svg+xml," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#f59e0b"/></svg>')
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { margin: 0; font: 15px/1.5 -apple-system, system-ui, sans-serif; background: #fbf8f3; color: #1c1917 }
  header { background: #fbf8f3; padding: 14px 24px; border-bottom: 1px solid #e7e0d5 }
  main { padding: 24px } a { color: #b45309 } #blank { height: 220px }
</style></head>
<body><header><strong>Busy Bee test</strong> · ${title}</header><main>${body}</main></body></html>`

const pages = {
  '/': page('Home', `
    <p><a id="to-a" href="/a">Page A</a> · <a id="to-slow" href="/slow">Slow page</a> · <a id="to-b" href="/b">Page B</a></p>
    <p><a id="external" href="https://github.com/double-o-ai">External link</a> · <a id="email" href="mailto:hello@example.com">Email us</a></p>
    <p id="text">Every bee in the hive has a job. A worker bee builds, a scout bee searches, a guard bee watches the door.</p>
    <textarea id="notes" rows="2" cols="40" spellcheck="true">teh quick brown fox</textarea>
    <p><img id="logo" alt="logo" width="64" height="64" src="${logo}"></p>
    <div id="blank"></div>`),
  '/a': page('A', '<p>Page A. <a id="to-b" href="/b">On to B</a></p>'),
  '/b': page('B', '<p>Page B.</p>'),
  '/slow': page('Slow', '<p>This one took three seconds.</p>'),
}

http
  .createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    const body = pages[path]
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
      return
    }
    setTimeout(
      () => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body),
      path === '/slow' ? 3000 : 0,
    )
  })
  .listen(port, '127.0.0.1', () => console.log(`test server on ${port}`))
