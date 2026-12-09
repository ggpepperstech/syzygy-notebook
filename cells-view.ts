import { renderCellOutputs } from './cell-outputs'
import { createCellSource } from './cell-source'
import type { IpynbCell } from './parse'
import type { Draft } from './document'

type CellActions = {
  edit(id: string, source: string): void
  flush(): void
  run(id: string): void
  resolveDraft(id: string, keep: boolean): void
}

export function createCellsView(main: HTMLElement, actions: CellActions) {
  const rows = new Map<string, ReturnType<typeof createRow>>()
  const isMac = /Mac/.test(navigator.userAgent)

  function createRow(id: string) {
    const row = document.createElement('section')
    row.dataset.cellId = id
    row.innerHTML = `
    <div class="gutter"><span class="count"></span><button type="button" class="run">Run</button></div>
    <div>
      <label class="label"></label>
      <div class="cell-source">
        <div class="markdown-preview markdown-body" role="button" tabindex="0"
             aria-label="Edit Markdown cell" title="Double-click or press Enter to edit" hidden></div>
        <div class="source-editor" tabindex="-1">
          <pre class="source-highlight" aria-hidden="true" hidden></pre>
          <textarea spellcheck="false" autocapitalize="off"></textarea>
        </div>
      </div>
      <div class="conflict" role="status" hidden>
        Cell changed while you were typing.
        <button type="button" class="keep">Use draft</button>
        <button type="button" class="discard">Use updated cell</button>
      </div>
      <div class="cell-outputs" hidden></div>
    </div>
  `
    const source = createCellSource(
      row.querySelector<HTMLElement>('.cell-source')!,
      (value) => actions.edit(id, value),
      actions.flush
    )
    const label = row.querySelector('label')!
    const run = row.querySelector<HTMLButtonElement>('.run')!
    const gutter = row.querySelector<HTMLElement>('.gutter')!
    const count = row.querySelector('.count')!
    const conflict = row.querySelector<HTMLElement>('.conflict')!
    const output = row.querySelector<HTMLElement>('.cell-outputs')!
    source.input.id = `cell-${id}`
    label.htmlFor = source.input.id
    run.setAttribute('aria-label', 'Run cell')
    run.title = isMac ? 'Run cell (⌘+Enter or Shift+Enter)' : 'Run cell (Ctrl+Enter or Shift+Enter)'
    run.addEventListener('click', () => actions.run(id))
    row.addEventListener('keydown', (event) => {
      const mod = isMac ? event.metaKey : event.ctrlKey
      if (
        event.defaultPrevented ||
        run.disabled ||
        run.hidden ||
        event.isComposing ||
        event.key !== 'Enter' ||
        event.altKey ||
        event.shiftKey === mod
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      actions.run(id)
      if (event.shiftKey) {
        row.nextElementSibling
          ?.querySelector<HTMLElement>(
            '.markdown-preview:not([hidden]), .source-editor:not([hidden]) textarea'
          )
          ?.focus()
      }
    })
    const keep = row.querySelector<HTMLButtonElement>('.keep')!
    const discard = row.querySelector<HTMLButtonElement>('.discard')!
    keep.addEventListener('click', () => actions.resolveDraft(id, true))
    discard.addEventListener('click', () => actions.resolveDraft(id, false))
    return {
      row,
      source,
      label,
      run,
      gutter,
      count,
      conflict,
      output,
      outputKey: '',
      keep,
      discard
    }
  }

  return ({
    cells,
    language,
    readOnly,
    drafts,
    conflicts,
    running,
    connectionPending
  }: {
    cells: IpynbCell[]
    language: string
    readOnly: boolean
    drafts: ReadonlyMap<string, Draft>
    conflicts: ReadonlySet<string>
    running: string | null
    connectionPending: boolean
  }) => {
    const seen = new Set<string>()
    const python = language === 'python'
    let anchor = main.firstElementChild
    cells.forEach((cell, index) => {
      const id = cell.id ?? `read-only-${index}`
      seen.add(id)
      const view = rows.get(id) ?? createRow(id)
      rows.set(id, view)
      if (view.row !== anchor) {
        main.insertBefore(view.row, anchor)
      }
      anchor = view.row.nextElementSibling
      view.label.textContent =
        cell.kind === 'markdown' ? 'Markdown' : cell.kind === 'raw' ? 'Raw' : language
      view.label.toggleAttribute('data-code', cell.kind === 'code')
      const source = drafts.get(id)?.source ?? cell.source
      const runningThisCell = running === id
      view.source.update(
        source,
        cell.kind,
        cell.language,
        readOnly || runningThisCell || cell.kind === 'raw' || !cell.id
      )
      view.gutter.hidden = cell.kind !== 'code'
      view.gutter.style.visibility = cell.kind === 'code' ? 'visible' : 'hidden'
      view.run.hidden = cell.kind !== 'code'
      view.run.disabled = readOnly || !python || connectionPending || running !== null
      view.count.textContent = runningThisCell ? '[*]' : `[${cell.executionCount ?? ' '}]`
      view.keep.hidden = false
      view.keep.disabled = runningThisCell
      view.discard.textContent = 'Use updated cell'
      view.conflict.hidden = !conflicts.has(id)
      const outputKey = JSON.stringify(cell.outputs)
      if (outputKey !== view.outputKey) {
        view.outputKey = outputKey
        renderCellOutputs(view.output, cell.outputs)
      }
    })
    for (const [id, view] of rows) {
      if (!seen.has(id)) {
        if (drafts.has(id)) {
          view.label.textContent = 'Removed cell draft'
          view.label.removeAttribute('data-code')
          view.source.update(drafts.get(id)?.source ?? '', 'raw', 'raw', true)
          view.gutter.style.visibility = 'hidden'
          view.conflict.hidden = false
          view.keep.hidden = true
          view.discard.textContent = 'Discard draft'
          continue
        }
        view.row.remove()
        rows.delete(id)
      }
    }
  }
}
