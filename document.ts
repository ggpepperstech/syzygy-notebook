import { updateIpynbCellSources, withIpynbCellIds } from './cell-mutations'
import { parseIpynb, type IpynbCell } from './parse'
import { rebaseIpynbSourceDrafts, type IpynbSourceDraftBase } from './source-drafts'

export type TextDocument = {
  version: number
  readOnly: boolean
  content: { kind: 'text'; text: string }
}

export type DocumentApi = {
  get(): Promise<TextDocument>
  onDidChange(handler: (document: TextDocument) => void): void
  applyEdit(edit: { baseVersion: number; content: TextDocument['content'] }): Promise<void>
}

export type Draft = { source: string; base: IpynbSourceDraftBase }

export type DocumentEditGuard = {
  check(): void
  admit(): Promise<unknown>
}

const maxSourcePreviewLength = 512
// Even with JSON escaping, this stays below the 48 KiB source page budget.
const cellSourceChunkLength = 8000

function previewCellSource(cell: IpynbCell): string {
  const opening = cell.source
    .trimStart()
    .slice(0, maxSourcePreviewLength)
    .replace(/[\uD800-\uDBFF]$/, '')
  if (cell.kind === 'code' && cell.language === 'python') {
    const comments = opening.match(/^(?:[ \t]*#[^\n]*(?:\n|$))+/)?.[0]
    if (comments) {
      return comments.trimEnd()
    }
  }
  return opening.split('\n', 1)[0]
}

export class NotebookDocument {
  readonly drafts = new Map<string, Draft>()
  readonly conflicts = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private document: DocumentApi,
    private current: TextDocument,
    private render: () => void,
    private storeDraft: (id: string, source?: string) => void
  ) {
    document.onDidChange((next) => {
      this.current = next
      this.render()
    })
  }

  get text() {
    return this.current.content.text
  }

  get notebook() {
    return parseIpynb(this.text)
  }

  get readOnly() {
    return this.current.readOnly
  }

  cell(id: string): { cell: IpynbCell; index: number } {
    const { cells } = this.notebook
    const index = cells.findIndex((cell) => cell.id === id)
    if (index === -1) {
      throw new Error('Cell no longer exists. Read the notebook again.')
    }
    return { cell: cells[index], index }
  }

  draft(id: string, source: string) {
    const existing = this.drafts.get(id)
    const { cell } = this.cell(id)
    this.drafts.set(id, {
      source,
      base: existing?.base ?? { source: cell.source, cellKinds: [] }
    })
    this.storeDraft(id, source)
  }

  discardDraft(id: string) {
    this.drafts.delete(id)
    this.conflicts.delete(id)
    this.storeDraft(id)
  }

  serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.catch(() => {})
    return result
  }

  async commit(transform: (text: string) => string, guard?: DocumentEditGuard) {
    if (this.readOnly) {
      throw new Error('Notebook is read-only.')
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      guard?.check()
      this.current = await this.document.get()
      guard?.check()
      const base = this.current
      const text = transform(base.content.text)
      if (text === base.content.text) {
        return
      }
      if (guard) {
        await guard.admit()
        guard.check()
      }
      try {
        await this.document.applyEdit({
          baseVersion: base.version,
          content: { kind: 'text', text }
        })
        this.current = await this.document.get()
        return
      } catch (error) {
        if (
          attempt > 0 ||
          !(error instanceof Error && 'code' in error && error.code === 'conflict')
        ) {
          throw error
        }
      }
    }
  }

  async initialize(guard?: DocumentEditGuard) {
    if (!this.readOnly) {
      await this.commit((text) => {
        parseIpynb(text)
        return withIpynbCellIds(text)
      }, guard)
    }
    this.render()
  }

  async flushDrafts() {
    if (this.drafts.size === 0) {
      return
    }
    const snapshot = new Map(this.drafts)
    let written = new Set<string>()
    await this.commit((text) => {
      const cells = parseIpynb(text).cells
      const rebased = rebaseIpynbSourceDrafts(
        cells,
        Object.fromEntries(Array.from(snapshot, ([key, draft]) => [key, draft.source])),
        Object.fromEntries(Array.from(snapshot, ([key, draft]) => [key, draft.base]))
      )
      written = new Set(rebased.updates.map(({ key }) => key))
      return updateIpynbCellSources(text, rebased.updates)
    })
    const currentSources = new Map(this.notebook.cells.map(({ id, source }) => [id, source]))
    for (const [id, committed] of snapshot) {
      const draft = this.drafts.get(id)
      if (!draft) {
        continue
      }
      const accepted = currentSources.get(id) === committed.source
      if (draft !== committed && (accepted || written.has(id))) {
        draft.base = { source: committed.source, cellKinds: [] }
      }
      if (!accepted) {
        this.conflicts.add(id)
      } else if (draft === committed) {
        this.discardDraft(id)
      } else {
        this.conflicts.delete(id)
      }
    }
    this.render()
  }

  checkSource(
    id: string,
    expectedSource: string,
    conflictMessage = 'Cell source changed. Read the notebook again before editing or running it.'
  ) {
    const result = this.cell(id)
    if (result.cell.source !== expectedSource || this.drafts.has(id)) {
      throw new Error(conflictMessage)
    }
    return result
  }

  async readCell(cellId: string, cursor?: string) {
    const { cell } = this.cell(cellId)
    const { source, kind, executionCount } = cell
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
    const sourceHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    let start = 0
    if (cursor !== undefined) {
      const match = /^([0-9a-f]{64}):([1-9]\d*)$/.exec(cursor)
      if (!match) {
        throw new Error('Invalid cell read cursor.')
      }
      if (match[1] !== sourceHash) {
        throw new Error('Cell source changed during the read. Restart read_cell without a cursor.')
      }
      start = Number(match[2])
      if (start >= source.length || (source.codePointAt(start - 1) ?? 0) > 0xffff) {
        throw new Error('Invalid cell read cursor.')
      }
    }
    let end = Math.min(start + cellSourceChunkLength, source.length)
    if ((source.codePointAt(end - 1) ?? 0) > 0xffff) {
      end -= 1
    }
    return {
      cellId,
      kind,
      executionCount,
      source: source.slice(start, end),
      sourceHash,
      ...(this.conflicts.has(cellId) ? { conflictingDraft: true } : {}),
      ...(end < source.length ? { nextCursor: `${sourceHash}:${end}` } : {})
    }
  }

  readPage(notebookId: string, afterCellId?: string) {
    const { cells, language } = this.notebook
    const start = afterCellId === undefined ? 0 : this.cell(afterCellId).index + 1
    const page = []
    const encoder = new TextEncoder()
    let bytes = 0
    for (const cell of cells.slice(start)) {
      const { id, kind, source, executionCount } = cell
      const info = {
        id,
        kind,
        executionCount,
        ...(id && this.conflicts.has(id) ? { conflictingDraft: true } : {})
      }
      const entry = { ...info, source }
      const size = encoder.encode(JSON.stringify(entry)).length + 1
      if (size > 48 * 1024) {
        if (page.length > 0) {
          break
        }
        page.push({ ...info, sourceTooLarge: true, sourcePreview: previewCellSource(cell) })
        break
      }
      if (bytes + size > 48 * 1024) {
        break
      }
      bytes += size
      page.push(entry)
    }
    return {
      notebookId,
      language,
      cells: page,
      ...(start + page.length < cells.length ? { nextAfterCellId: page.at(-1)?.id } : {})
    }
  }
}
