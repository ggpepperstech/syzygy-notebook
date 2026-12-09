import { readRunOutputKey } from './cell-mutations'
import { NotebookDocument } from './document'
import { createDraftRecovery, draftRecoveryMarkup } from './draft-recovery'
import type { ToolRequest } from './editor-api'
import { executeDocumentTool, finishCellRun, insertCell } from './editor-tools'
import { applyTypography, styles } from './editor-style'
import { createCellsView } from './cells-view'

const style = document.createElement('style')
style.textContent = styles
document.head.append(style)
document.body.innerHTML = `
  <header>
    <strong>Notebook</strong><span id="status" role="status"></span>
    <div class="actions">
      <button id="connect" type="button">Connect agent</button>
      <button id="code" type="button">+ Code</button>
      <button id="markdown" type="button">+ Markdown</button>
    </div>
  </header>
  <div id="message" role="alert" hidden></div>
  ${draftRecoveryMarkup}
  <main aria-label="Notebook cells"></main>
`

const status = document.querySelector<HTMLElement>('#status')!
const message = document.querySelector<HTMLElement>('#message')!
const connect = document.querySelector<HTMLButtonElement>('#connect')!
const addCode = document.querySelector<HTMLButtonElement>('#code')!
const addMarkdown = document.querySelector<HTMLButtonElement>('#markdown')!
const main = document.querySelector('main')!
let model: NotebookDocument
let notebookId: string | null = null
let connected = false
let connectionPending = false
let connectionGeneration = 0
let running: string | null = null
let draftTimer: ReturnType<typeof setTimeout> | undefined
let heartbeat: ReturnType<typeof setInterval> | undefined

function showError(error: unknown) {
  message.textContent = error instanceof Error ? error.message : String(error)
  message.hidden = false
}

function clearError() {
  message.hidden = true
}

const renderCells = createCellsView(main, {
  edit(id, source) {
    try {
      model.draft(id, source)
      clearTimeout(draftTimer)
      draftTimer = setTimeout(() => this.flush(), 275)
    } catch (error) {
      showError(error)
    }
  },
  flush() {
    void model.serialize(() => model.flushDrafts()).catch(showError)
  },
  run(id) {
    void runFromEditor(id)
  },
  resolveDraft(id, keep) {
    const draft = model.drafts.get(id)
    if (keep && draft) {
      draft.base = { source: model.cell(id).cell.source, cellKinds: [] }
      this.flush()
    } else {
      model.discardDraft(id)
      render()
    }
  }
})

function render() {
  try {
    const { cells, language } = model.notebook
    renderCells({
      cells,
      language,
      readOnly: model.readOnly,
      drafts: model.drafts,
      conflicts: model.conflicts,
      running,
      connectionPending
    })
    connect.disabled = connectionPending || (!connected && (model.readOnly || running !== null))
    connect.textContent = connected ? 'Disconnect agent' : 'Connect agent'
    addCode.disabled = addMarkdown.disabled = model.readOnly
    status.textContent = [
      `${cells.length} ${cells.length === 1 ? 'cell' : 'cells'}`,
      language,
      running ? 'Running cell…' : '',
      connected && notebookId ? `Agent connected (${notebookId.slice(0, 8)})` : ''
    ]
      .filter(Boolean)
      .join(' · ')
  } catch (error) {
    connect.disabled = addCode.disabled = addMarkdown.disabled = true
    showError(error)
  }
}

async function attach(expose?: boolean) {
  if (notebookId && expose === undefined) {
    return
  }
  if (expose === false) {
    connectionGeneration += 1
  }
  connectionPending = true
  render()
  try {
    const result = await orca.plugin.request('notebook.connect', {
      notebookId,
      ...(expose === undefined ? {} : { expose })
    })
    notebookId = result.notebookId
    connected = result.exposed
    if (!heartbeat) {
      heartbeat = setInterval(() => {
        if (connectionPending || !notebookId) {
          return
        }
        const id = notebookId
        void orca.plugin.request('notebook.connect', { notebookId: id }).catch((error: unknown) => {
          if (notebookId === id && !connectionPending) {
            notebookId = null
            connected = false
            clearInterval(heartbeat)
            heartbeat = undefined
            render()
            showError(error)
          }
        })
      }, 15_000)
    }
  } finally {
    connectionPending = false
    render()
  }
}

async function runCell(
  id: string,
  expectedSource?: string,
  requestId?: string,
  checkRequest?: () => void
) {
  const sessionId = notebookId
  if (!sessionId) {
    throw new Error('Notebook session ended. Try again.')
  }
  if (running) {
    throw new Error('The kernel is already running a cell.')
  }
  running = id
  render()
  try {
    const { source, outputKey } = await model.serialize(async () => {
      checkRequest?.()
      await model.flushDrafts()
      checkRequest?.()
      const source = expectedSource ?? model.cell(id).cell.source
      const { cell, index } = model.checkSource(id, source)
      if (cell.kind !== 'code' || model.notebook.language !== 'python' || model.readOnly) {
        throw new Error('Run requires a writable Python code cell.')
      }
      return { source, outputKey: readRunOutputKey(model.text, index) }
    })
    checkRequest?.()
    const result = await orca.plugin
      .request(
        'notebook.run',
        { notebookId: sessionId, source, ...(requestId === undefined ? {} : { requestId }) },
        { timeoutMs: 112_000 }
      )
      .catch((error: Error & { code?: string }) => {
        if (requestId !== undefined && error.code === 'timeout') {
          throw new Error(
            'The editor did not confirm the run. Python may have executed the cell. Check before retrying.'
          )
        }
        throw error
      })
    const completed = await finishCellRun(model, id, source, outputKey, result)
    if (completed.attachment.status !== 'attached') {
      const notice = completed.execution === 'executed' ? 'Python already ran. ' : ''
      showError(notice + completed.attachment.reason)
    }
    return completed
  } finally {
    running = null
    render()
  }
}

async function runFromEditor(id: string) {
  clearError()
  try {
    await attach()
    await runCell(id)
  } catch (error) {
    showError(error)
  }
}

async function executeTool(request: ToolRequest) {
  const { id, args, name, notebookId: targetId, deadline } = request
  const generation = connectionGeneration
  const check = () => {
    if (
      !connected ||
      connectionPending ||
      targetId !== notebookId ||
      generation !== connectionGeneration ||
      Date.now() >= deadline
    ) {
      throw new Error('The agent request ended before submission.')
    }
  }
  check()
  if (name === 'run_cell') {
    return runCell(args.cellId, args.expectedSource, id, check)
  }
  const result = await executeDocumentTool(
    model,
    request,
    {
      check,
      admit: () => orca.plugin.request('notebook.admitDocumentEdit', { notebookId: targetId, id })
    },
    () => running
  )
  if (name === 'edit_cell' || name === 'insert_cell') {
    render()
  }
  return result
}

async function start() {
  if (orca.host.has('editor.readTypography')) {
    orca.on('editor.typography.changed', applyTypography)
    void orca.host
      .call('editor.readTypography')
      .then(applyTypography)
      .catch(() => {})
  }
  const storeDraft = await createDraftRecovery()
  model = new NotebookDocument(orca.document, await orca.document.get(), render, storeDraft)
  orca.on('editor.flush', () =>
    model.serialize(async () => {
      await model.flushDrafts()
      if (model.drafts.size > 0) {
        throw new Error('Resolve conflicting cell drafts before saving.')
      }
    })
  )
  await model.serialize(() => model.initialize())
  orca.plugin.on('notebook.request', (request: ToolRequest) => {
    // Orca can deliver a worker post to multiple editor frames in the same window.
    const { id, notebookId: targetId } = request
    if (targetId !== notebookId || !connected) {
      return
    }
    void executeTool(request)
      .then(
        (result) => orca.plugin.request('notebook.complete', { notebookId: targetId, id, result }),
        (error: Error) =>
          orca.plugin.request('notebook.complete', {
            notebookId: targetId,
            id,
            error: error.message
          })
      )
      .catch(showError)
  })
  connect.addEventListener('click', () => {
    clearError()
    void attach(!connected).catch(showError)
  })
  addCode.addEventListener(
    'click',
    () => void model.serialize(() => insertCell(model, 'code', '')).then(render, showError)
  )
  addMarkdown.addEventListener(
    'click',
    () => void model.serialize(() => insertCell(model, 'markdown', '')).then(render, showError)
  )
  window.addEventListener('pagehide', () => {
    connectionGeneration += 1
    if (notebookId) {
      void orca.plugin.request('notebook.close', { notebookId }).catch(() => {})
    }
  })
}

void start().catch(showError)
