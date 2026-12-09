import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'

const directory = await mkdtemp(join(tmpdir(), 'syzygy-document-'))
after(() => rm(directory, { recursive: true, force: true }))
const bundle = join(directory, 'document.mjs')
await build({
  stdin: {
    contents: 'export * from "./document.ts"; export * from "./editor-tools.ts"',
    resolveDir: fileURLToPath(new URL('../', import.meta.url))
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundle
})
const { NotebookDocument, executeDocumentTool } = await import(pathToFileURL(bundle))

function notebook(cells) {
  const current = {
    version: 1,
    readOnly: true,
    content: { kind: 'text', text: JSON.stringify({ nbformat: 4, cells }) }
  }
  return new NotebookDocument({ onDidChange() {} }, current, () => {}, () => {})
}

test('an oversized cell exposes its leading comments without changing pagination or edit checks', () => {
  const comments = '# Load the sample data\n# Keep the original column names'
  const largeSource = `\n${comments}\n${'value = 1\n'.repeat(6_000)}`
  const ordinary = { id: 'first', cell_type: 'code', source: 'value = 0' }
  const model = notebook([
    ordinary,
    { id: 'large', cell_type: 'code', source: largeSource },
    { id: 'last', cell_type: 'code', source: 'print(value)' }
  ])

  const first = model.readPage('notebook')
  assert.equal(first.cells[0].source, ordinary.source)
  assert.equal(first.nextAfterCellId, 'first')

  const middle = model.readPage('notebook', first.nextAfterCellId)
  assert.deepEqual(middle.cells, [
    { id: 'large', kind: 'code', executionCount: null, sourceTooLarge: true, sourcePreview: comments }
  ])
  assert.equal(middle.nextAfterCellId, 'large')
  assert.equal(model.readPage('notebook', middle.nextAfterCellId).cells[0].source, 'print(value)')
  assert.throws(() => model.checkSource('large', comments), /Cell source changed/)
  assert.equal(model.checkSource('large', largeSource).cell.source, largeSource)
})

test('an oversized first line gets a bounded preview and Markdown stops at the first line', () => {
  const longLine = `x${'😀'.repeat(20_000)}`
  const model = notebook([
    { id: 'code', cell_type: 'code', source: longLine },
    { id: 'markdown', cell_type: 'markdown', source: `\n# Heading\n# Another heading\n${longLine}` }
  ])

  const { sourcePreview } = model.readPage('notebook').cells[0]
  assert.equal(sourcePreview, `x${'😀'.repeat(255)}`)
  assert.equal(model.readPage('notebook', 'code').cells[0].sourcePreview, '# Heading')
})

test('only read_cell returns a full-source hash and large cells can be reconstructed', async () => {
  const text = `${'x'.repeat(7999)}😀${'\nvalue = 1'.repeat(5000)}`
  const sourceHash = createHash('sha256').update(text).digest('hex')
  const cell = { id: 'large', cell_type: 'code', source: text }
  const model = notebook([cell, { id: 'small', cell_type: 'code', source: 'print(42)' }])
  const read = (target, name, args = {}) =>
    executeDocumentTool(target, { notebookId: 'notebook', name, args }, { check() {} }, () => null)

  const list = await read(model, 'read_notebook')
  assert.equal(list.cells[0].sourceTooLarge, true)
  assert.equal(Object.hasOwn(list.cells[0], 'sourceHash'), false)
  const smallList = await read(model, 'read_notebook', { afterCellId: 'large' })
  assert.equal(smallList.cells[0].source, 'print(42)')
  assert.equal(Object.hasOwn(smallList.cells[0], 'sourceHash'), false)

  const readCell = (target, cursor) => read(target, 'read_cell', { cellId: 'large', cursor })
  let part = await readCell(model)
  assert.equal(part.sourceHash, sourceHash)
  assert.ok(part.nextCursor)
  await assert.rejects(
    readCell(notebook([{ ...cell, source: `${text} changed` }]), part.nextCursor),
    /changed.*restart/i
  )
  let combined = ''
  while (true) {
    assert.equal(part.sourceHash, sourceHash)
    assert.ok(part.source.isWellFormed())
    combined += part.source
    if (!part.nextCursor) break
    part = await readCell(model, part.nextCursor)
  }
  assert.equal(combined, text)
})
