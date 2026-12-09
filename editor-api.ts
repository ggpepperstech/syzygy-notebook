import type { DocumentApi } from './document'

export type EditorTypography = {
  cssFontFamily: string
  fontSize: number
  fontWeight: string
  lineHeight: number
}

export type CellRunResult = {
  outputs: Record<string, unknown>[]
  executionCount: number | null
  status: string | null
}

export type ToolRequest = {
  id: string
  notebookId: string
  name: string
  deadline: number
  cellId?: string
  args: {
    source: string
    expectedSource: string
    cellId: string
    afterCellId?: string
    cursor?: string
    kind: 'code' | 'markdown'
  }
}

declare global {
  const orca: {
    document: DocumentApi
    on(event: 'editor.flush', handler: () => Promise<void>): void
    on(event: 'editor.typography.changed', handler: (value: EditorTypography) => void): void
    host: {
      has(method: 'editor.readTypography'): boolean
      call(method: 'editor.readTypography'): Promise<EditorTypography>
    }
    plugin: {
      request(
        name: 'notebook.connect',
        input: unknown
      ): Promise<{ notebookId: string; exposed: boolean }>
      request(
        name: 'notebook.run',
        input: unknown,
        options: { timeoutMs: number }
      ): Promise<CellRunResult>
      request(
        name: 'notebook.close' | 'notebook.complete' | 'notebook.admitDocumentEdit',
        input: unknown
      ): Promise<unknown>
      on(event: 'notebook.request', handler: (request: ToolRequest) => void): void
    }
  }
}
