import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import activate, { deactivate } from '../worker.mjs'

const adapter = fileURLToPath(new URL('../mcp.mjs', import.meta.url))

test('the MCP adapter can discover a connected notebook over the local bridge', { timeout: 10_000 }, async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'sn-'))
  const cwd = process.cwd()
  const { HOME, LOCALAPPDATA } = process.env
  process.env.HOME = sandbox
  process.env.LOCALAPPDATA = sandbox
  process.chdir(sandbox)
  t.after(async () => {
    await deactivate()
    process.chdir(cwd)
    if (HOME === undefined) delete process.env.HOME
    else process.env.HOME = HOME
    if (LOCALAPPDATA === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = LOCALAPPDATA
    await rm(sandbox, { recursive: true, force: true })
  })

  const handlers = new Map()
  const context = { panel: { id: 'test-editor', surface: 'editor', contributionId: 'notebook' } }
  activate({
    panels: {
      handle: (name, handler) => handlers.set(name, handler),
      post: (_topic, { id, notebookId, name, args }) => {
        const result = name === 'read_cell' ? { cellId: args.cellId, cursor: args.cursor } : { notebookId }
        handlers.get('notebook.complete')({ id, notebookId, result }, context)
      }
    }
  })
  const { notebookId } = await handlers.get('notebook.connect')(
    { notebookId: null, expose: true },
    context
  )

  if (process.platform === 'win32') {
    const directory = join(sandbox, 'Syzygy Notebook')
    const [locator] = await readdir(directory)
    const endpoint = JSON.parse(await readFile(join(directory, locator), 'utf8'))
    assert.ok(endpoint.socketPath.startsWith('\\\\.\\pipe\\syzygy-notebook-'))
    const wrongToken = `${endpoint.token[0] === '0' ? '1' : '0'}${endpoint.token.slice(1)}`
    for (const headers of [{}, { Authorization: `Bearer ${wrongToken}` }]) {
      const status = await new Promise((resolve, reject) => {
        const unauthorized = request(
          { socketPath: endpoint.socketPath, path: '/tool', method: 'POST', headers },
          (response) => {
            response.resume()
            resolve(response.statusCode)
          }
        )
        unauthorized.on('error', reject)
        unauthorized.end('{"name":"list_notebooks","args":{}}')
      })
      assert.equal(status, 401)
    }
  }

  const child = spawn(process.execPath, [...process.execArgv, adapter], {
    cwd: sandbox, env: process.env, stdio: ['pipe', 'pipe', 'inherit']
  })
  t.after(() => child.kill())
  const output = createInterface({ input: child.stdout })
  const reply = once(output, 'line')
  child.stdin.write(`${JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_notebooks' }
  })}\n`)
  const [line] = await reply
  assert.deepEqual(JSON.parse(line).result.structuredContent, { notebooks: [{ notebookId }] })

  const cellReply = once(output, 'line')
  child.stdin.write(`${JSON.stringify({
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: 'read_cell', arguments: { notebookId, cellId: 'target', cursor: 'example-cursor' }
    }
  })}\n`)
  const [cellLine] = await cellReply
  assert.deepEqual(JSON.parse(cellLine).result.structuredContent, { cellId: 'target', cursor: 'example-cursor' })
  child.stdin.end()
  assert.deepEqual(await once(child, 'exit'), [0, null])
})
