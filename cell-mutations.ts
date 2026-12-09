import { createNonSecureContextUuid as createBrowserUuid } from './uuid'
import { isRecord, parseNotebookRoot, type IpynbCellKind } from './parse'

function splitIpynbSource(source: string): string[] {
  if (!source) {
    return []
  }
  const lines: string[] = []
  let lineStart = 0
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) !== 10) {
      continue
    }
    lines.push(source.slice(lineStart, index + 1))
    lineStart = index + 1
  }
  if (lineStart < source.length) {
    lines.push(source.slice(lineStart))
  }
  return lines
}

function ensureCell(cells: unknown[], index: number): Record<string, unknown> {
  const cell = cells[index]
  if (!isRecord(cell)) {
    throw new Error('Notebook cell no longer exists')
  }
  return cell
}

function serializeNotebook(root: Record<string, unknown>): string {
  return `${JSON.stringify(root, null, 1)}\n`
}

export function updateIpynbCellSources(
  content: string,
  updates: { index: number; source: string }[]
): string {
  if (updates.length === 0) {
    return content
  }
  const { root, cells } = parseNotebookRoot(content)
  for (const update of updates) {
    ensureCell(cells, update.index).source = splitIpynbSource(update.source)
  }
  return serializeNotebook(root)
}

export function insertIpynbCell(
  content: string,
  index: number,
  kind: IpynbCellKind,
  language: string,
  source: string,
  id: string
): string {
  const { root, cells } = parseNotebookRoot(content)
  const nextCell: Record<string, unknown> = {
    cell_type: kind,
    id,
    metadata: {},
    source: splitIpynbSource(source)
  }
  if (kind === 'code') {
    nextCell.execution_count = null
    nextCell.outputs = []
    nextCell.metadata = { vscode: { languageId: language } }
  }
  cells.splice(Math.min(Math.max(index, 0), cells.length), 0, nextCell)
  return serializeNotebook(root)
}

function runOutputKey(cell: Record<string, unknown>): string {
  return JSON.stringify([cell.outputs, cell.execution_count])
}

export function readRunOutputKey(content: string, index: number): string {
  return runOutputKey(ensureCell(parseNotebookRoot(content).cells, index))
}

export function updateIpynbCellRun(
  content: string,
  index: number,
  outputs: Record<string, unknown>[],
  executionCount: number | null,
  expectedOutputKey: string
): string {
  const { root, cells } = parseNotebookRoot(content)
  const cell = ensureCell(cells, index)
  if (runOutputKey(cell) !== expectedOutputKey) {
    throw new Error('Cell output changed while Python was running.')
  }
  // Like Jupyter, store stream text as lines so notebook diffs stay line-oriented.
  cell.outputs = outputs.map((output) =>
    output.output_type === 'stream' && typeof output.text === 'string'
      ? { ...output, text: splitIpynbSource(output.text) }
      : output
  )
  cell.execution_count = executionCount
  return serializeNotebook(root)
}

/** Gives every cell an nbformat 4.5 id, as Jupyter does when it upgrades a 4.4 notebook. */
export function withIpynbCellIds(content: string): string {
  const { root, cells } = parseNotebookRoot(content)
  const seen = new Set<string>()
  let changed = false
  for (const cell of cells.filter(isRecord)) {
    let id = typeof cell.id === 'string' ? cell.id : ''
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || seen.has(id)) {
      id = createBrowserUuid()
      cell.id = id
      changed = true
    }
    seen.add(id)
  }
  if (!changed && typeof root.nbformat_minor === 'number' && root.nbformat_minor >= 5) {
    return content
  }
  root.nbformat_minor = Math.max(
    typeof root.nbformat_minor === 'number' ? root.nbformat_minor : 0,
    5
  )
  return serializeNotebook(root)
}
