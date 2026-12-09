import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import {
  MAX_MESSAGE,
  WINDOWS_PIPE_PREFIX,
  publishSocket,
  readJson,
  runtimePaths
} from './local-ipc.mjs'
import { startKernel, waitForRequest } from './kernel.mjs'
import { validateTool } from './tools.mjs'

const leaseMs = 90_000
const editorReplyMs = 8_000
const runReplyMs = 115_000
const windows = process.platform === 'win32'
const defaultPython = windows ? 'python' : 'python3'
let dispose

export default function activate(orca) {
  let bridge
  const sessions = new Map()

  function rejectPending(session, message) {
    for (const request of session.pending.values()) {
      request.cancel(message)
    }
  }

  async function release(session) {
    sessions.delete(session.notebookId)
    clearTimeout(session.timer)
    rejectPending(session, 'Notebook session ended. Use list_notebooks again.')
    await session.kernel?.stop()
  }

  function editorPanel(panel) {
    if (panel?.surface !== 'editor' || panel.contributionId !== 'notebook') {
      throw new Error('This operation requires the notebook editor.')
    }
    return panel.id
  }

  function ownedSession(input, { panel }) {
    const panelId = editorPanel(panel)
    const session = sessions.get(input?.notebookId)
    if (!session || session.panelId !== panelId) {
      throw new Error('Notebook session ended. Connect again.')
    }
    return session
  }

  async function askEditor({ name, args }, signal) {
    if (!validateTool(name, args)) {
      throw new Error('Invalid notebook tool arguments.')
    }
    if (name === 'list_notebooks') {
      // Frame teardown can drop the close request, so check that the frame can still answer.
      const probes = [...sessions.values()]
        .filter((session) => session.exposed)
        .map((session) => requestEditor(session, name, args, signal, 3_000))
      const results = await Promise.allSettled(probes)
      return {
        notebooks: results.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        )
      }
    }
    const session = sessions.get(args.notebookId)
    if (!session?.exposed) {
      throw new Error('Notebook session is unavailable. Use list_notebooks again.')
    }
    return requestEditor(session, name, args, signal)
  }

  async function requestEditor(session, name, args, signal, timeoutMs = editorReplyMs) {
    signal.throwIfAborted()
    const { pending } = session
    if (pending.size >= 8) {
      throw new Error('The notebook already has pending requests.')
    }
    const id = randomUUID()
    const deadline = Date.now() + timeoutMs
    const cellId =
      name === 'insert_cell'
        ? `mcp-${createHash('sha256').update(args.operationId).digest('hex').slice(0, 60)}`
        : undefined
    return new Promise((resolve, reject) => {
      const controller = new AbortController()
      const finish = (error, result) => {
        clearTimeout(request.timer)
        pending.delete(id)
        signal.removeEventListener('abort', disconnected)
        if (error) {
          reject(error)
        } else {
          resolve(result)
        }
      }
      const request = {
        name,
        deadline,
        signal: controller.signal,
        submitted: false,
        finish,
        cancel(reason) {
          const outcome = request.submitted
            ? 'Outcome unknown. Check the notebook before retrying.'
            : 'Request cancelled before submission.'
          const error = new Error(`${reason} ${outcome}`)
          controller.abort(error)
          finish(error)
        }
      }
      const disconnected = () => request.cancel('The agent stopped waiting for this request.')
      request.timer = setTimeout(() => request.cancel('The notebook request expired.'), timeoutMs)
      signal.addEventListener('abort', disconnected, { once: true })
      pending.set(id, request)
      try {
        orca.panels.post(
          'notebook.request',
          { id, notebookId: session.notebookId, name, args, deadline, ...(cellId && { cellId }) },
          { panel: session.panelId }
        )
      } catch (error) {
        finish(error)
      }
    })
  }

  function pendingRequest(session, id) {
    const request = session.pending.get(id)
    if (!request || !session.exposed) {
      throw new Error('The agent request ended.')
    }
    if (Date.now() >= request.deadline) {
      request.cancel('The notebook request expired.')
      throw request.signal.reason
    }
    return request
  }

  orca.panels.handle('notebook.connect', async (input, context) => {
    const panelId = editorPanel(context.panel)
    const session =
      input?.notebookId === null
        ? { notebookId: randomUUID(), panelId, pending: new Map(), exposed: false }
        : ownedSession(input, context)
    sessions.set(session.notebookId, session)
    clearTimeout(session.timer)
    session.timer = setTimeout(() => void release(session), leaseMs)
    if (input.expose === true) {
      bridge ??= openBridge(askEditor).catch((error) => {
        bridge = undefined
        throw error
      })
      await bridge
      if (!sessions.has(session.notebookId)) {
        throw new Error('Notebook session ended. Connect again.')
      }
      session.exposed = true
    } else if (input.expose === false) {
      session.exposed = false
      rejectPending(session, 'Agent access to this notebook was disconnected.')
    }
    return { notebookId: session.notebookId, exposed: session.exposed }
  })

  orca.panels.handle('notebook.close', async (input, context) => {
    await release(ownedSession(input, context))
    return null
  })

  orca.panels.handle('notebook.admitDocumentEdit', (input, context) => {
    context.signal?.throwIfAborted()
    const request = pendingRequest(ownedSession(input, context), input.id)
    if (!['edit_cell', 'insert_cell', 'read_notebook'].includes(request.name)) {
      throw new Error('This agent request cannot edit the document.')
    }
    // Orca may accept the frame's next write before the worker hears back.
    request.submitted = true
    return null
  })

  orca.panels.handle('notebook.complete', (input, context) => {
    const { pending } = ownedSession(input, context)
    const request = pending.get(input.id)
    if (request) {
      if (Date.now() >= request.deadline) {
        request.cancel('The notebook request expired.')
      } else {
        request.finish(
          typeof input.error === 'string' ? new Error(input.error) : null,
          input.result
        )
      }
    }
    return null
  })

  orca.panels.handle('notebook.run', async (input, context) => {
    const session = ownedSession(input, context)
    if (typeof input.source !== 'string' || input.source.length > 16384) {
      throw new Error('Python cell source exceeds the prototype size limit.')
    }
    if (session.running) {
      throw new Error('The kernel is already running a cell.')
    }
    let request
    if (input.requestId !== undefined) {
      request = pendingRequest(session, input.requestId)
      if (request.name !== 'run_cell' || request.submitted) {
        throw new Error('This agent request cannot run a cell.')
      }
      clearTimeout(request.timer)
      request.deadline = Date.now() + runReplyMs
      request.timer = setTimeout(() => request.cancel('The notebook request expired.'), runReplyMs)
    }
    const signal =
      context.signal && request
        ? AbortSignal.any([context.signal, request.signal])
        : (request?.signal ?? context.signal)
    session.running = true
    try {
      if (!session.kernel) {
        const python = await waitForRequest(orca.settings.get('python'), signal)
        signal?.throwIfAborted()
        if (request) {
          pendingRequest(session, input.requestId)
        }
        if (!sessions.has(session.notebookId)) {
          throw new Error('Notebook session ended.')
        }
        session.kernel = startKernel((typeof python === 'string' && python.trim()) || defaultPython)
      }
      return await session.kernel.run(input.source, signal, () => {
        signal?.throwIfAborted()
        if (request) {
          pendingRequest(session, input.requestId).submitted = true
        }
      })
    } catch (error) {
      if (!request?.submitted && signal?.aborted && error === signal.reason) {
        if (request && session.pending.has(input.requestId)) {
          request.cancel('The editor stopped waiting for this request.')
        }
        throw error
      }
      const failed = session.kernel
      session.kernel = undefined
      await failed?.stop()
      if (request?.submitted) {
        throw new Error(
          `${error.message} Python may have executed the cell. Check before retrying.`
        )
      }
      throw error
    } finally {
      session.running = false
    }
  })

  dispose = async () => {
    await Promise.all([...sessions.values()].map(release))
    const server = await bridge?.catch(() => undefined)
    await server?.close()
  }
}

export async function deactivate() {
  await dispose?.()
}

async function openBridge(dispatch) {
  const { directory, locator } = runtimePaths()
  const socketDir = windows ? undefined : await mkdtemp(join(directory, 'n-'))
  const socketPath = socketDir
    ? join(socketDir, 's')
    : `${WINDOWS_PIPE_PREFIX}${randomBytes(16).toString('hex')}`
  // Windows pipe names are machine-wide. Require a secret kept in the user's local app data.
  const token = windows ? randomBytes(32).toString('hex') : undefined
  const authorization = token && Buffer.from(`Bearer ${token}`)
  const server = createServer(async (request, response) => {
    if (authorization) {
      const provided = Buffer.from(request.headers.authorization ?? '')
      if (provided.length !== authorization.length || !timingSafeEqual(provided, authorization)) {
        response.writeHead(401, { 'Content-Type': 'application/json', Connection: 'close' })
        response.end(JSON.stringify({ error: 'Notebook bridge authorization failed.' }))
        return
      }
    }
    const agent = new AbortController()
    response.on('close', () => agent.abort())
    let result
    try {
      if (request.method !== 'POST' || request.url !== '/tool') {
        throw new Error('Unknown notebook bridge request.')
      }
      result = { result: await dispatch(await readJson(request), agent.signal) }
    } catch (error) {
      result = { error: error.message }
    }
    const body = JSON.stringify(result)
    response.setHeader('Content-Type', 'application/json')
    response.end(
      Buffer.byteLength(body) > MAX_MESSAGE
        ? JSON.stringify({ error: 'Notebook response exceeded the prototype size limit.' })
        : body
    )
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(socketPath, resolve)
    })
    await publishSocket(locator, token ? { socketPath, token } : socketPath)
  } catch (error) {
    server.close()
    if (socketDir) await rm(socketDir, { recursive: true, force: true })
    throw error
  }
  return {
    async close() {
      await new Promise((resolve) => server.close(resolve))
      if (socketDir) await rm(socketDir, { recursive: true, force: true })
    }
  }
}
