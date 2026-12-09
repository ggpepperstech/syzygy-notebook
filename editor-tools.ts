import { insertIpynbCell, updateIpynbCellRun, updateIpynbCellSources } from './cell-mutations'
import { summarizeCellOutputs } from './cell-outputs'
import type { DocumentEditGuard, NotebookDocument } from './document'
import type { CellRunResult, ToolRequest } from './editor-api'
import { concatIpynbMultilineString, parseIpynbOutput, type IpynbOutput } from './parse'
import { createNonSecureContextUuid } from './uuid'

export async function finishCellRun(
  model: NotebookDocument,
  id: string,
  source: string,
  outputKey: string,
  result: CellRunResult
) {
  const status = result.status ?? 'unknown'
  const summary = summarizeCellOutputs({
    id,
    executionCount: result.executionCount,
    outputs: result.outputs
      .map(parseIpynbOutput)
      .filter((output): output is IpynbOutput => !!output)
  })
  if (status !== 'ok' && status !== 'error') {
    const aborted = status === 'abort' || status === 'aborted'
    return {
      ...summary,
      status,
      execution: aborted ? ('not_executed' as const) : ('unknown' as const),
      attachment: {
        status: 'not_attached' as const,
        reason: aborted ? 'Python aborted this request.' : 'Python did not confirm execution.'
      }
    }
  }

  const completed = { ...summary, status, execution: 'executed' as const }
  try {
    await model.serialize(() =>
      model.commit((text) => {
        const { index, cell } = model.checkSource(
          id,
          source,
          'Cell source changed while Python was running.'
        )
        if (cell.kind !== 'code') {
          throw new Error('The cell type changed while Python was running.')
        }
        return updateIpynbCellRun(text, index, result.outputs, result.executionCount, outputKey)
      })
    )
    return { ...completed, attachment: { status: 'attached' as const } }
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    return {
      ...completed,
      attachment: {
        status:
          code === 'timeout' || code === 'cancelled'
            ? ('unknown' as const)
            : ('not_attached' as const),
        reason: error instanceof Error ? error.message : String(error)
      }
    }
  }
}

export async function insertCell(
  model: NotebookDocument,
  kind: 'code' | 'markdown',
  source: string,
  afterCellId?: string,
  cellId = createNonSecureContextUuid(),
  guard?: DocumentEditGuard
) {
  await model.commit((text) => {
    const { cells, language } = model.notebook
    const existing = cells.find((cell) => cell.id === cellId)
    if (existing) {
      if (existing.kind !== kind || existing.source !== concatIpynbMultilineString(source)) {
        throw new Error('A cell already uses this insert operation ID. Check the notebook.')
      }
      return text
    }
    const index = afterCellId === undefined ? cells.length : model.cell(afterCellId).index + 1
    return insertIpynbCell(text, index, kind, language, source, cellId)
  }, guard)
  return { cellId }
}

export function executeDocumentTool(
  model: NotebookDocument,
  request: ToolRequest,
  guard: DocumentEditGuard,
  runningCell: () => string | null
) {
  const { args, name, notebookId } = request
  if (name === 'list_notebooks') {
    guard.check()
    return Promise.resolve({ notebookId })
  }
  return model.serialize(async () => {
    guard.check()
    await model.flushDrafts()
    guard.check()
    if (name === 'read_notebook') {
      await model.initialize(guard)
      return model.readPage(notebookId, args.afterCellId)
    }
    if (name === 'read_cell') {
      const result = await model.readCell(args.cellId, args.cursor)
      guard.check()
      return result
    }
    if (name === 'insert_cell' && request.cellId) {
      return insertCell(model, args.kind, args.source, args.afterCellId, request.cellId, guard)
    }
    if (name === 'edit_cell') {
      await model.commit((text) => {
        if (runningCell() === args.cellId) {
          throw new Error('This cell is still running.')
        }
        const { cell, index } = model.checkSource(args.cellId, args.expectedSource)
        if (cell.kind === 'raw') {
          throw new Error('Raw cells are read-only.')
        }
        return updateIpynbCellSources(text, [{ index, source: args.source }])
      }, guard)
      return { cellId: args.cellId }
    }
    if (name === 'get_cell_outputs') {
      return summarizeCellOutputs(model.cell(args.cellId).cell)
    }
    throw new Error('Unknown notebook operation.')
  })
}
