import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { readConnection, readJson } from './local-ipc.mjs'
import { tools, validateTool } from './tools.mjs'

const active = new Map()
const unknownOutcome = () =>
  new Error('Notebook worker did not confirm the outcome. Check the notebook before retrying.')

async function callWorker(name, args, signal) {
  let connection
  try {
    connection = await readConnection()
  } catch (error) {
    if (name === 'list_notebooks' && error.code === 'ENOENT') {
      return { notebooks: [] }
    }
    throw new Error('Open a local notebook in Syzygy Notebook and select Connect agent.')
  }
  signal.throwIfAborted()
  const body = JSON.stringify({ name, args })
  return new Promise((resolve, reject) => {
    const message = request(
      { ...connection, method: 'POST', path: '/tool', agent: false, signal },
      (response) => {
        readJson(response).then(
          ({ result, error }) => {
            if (error) {
              reject(new Error(error))
            } else {
              resolve(result)
            }
          },
          () => reject(unknownOutcome())
        )
      }
    )
    message.on('error', (error) => {
      if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) {
        if (name === 'list_notebooks') {
          resolve({ notebooks: [] })
        } else {
          reject(
            new Error('Notebook worker unavailable. Open a notebook and select Connect agent.')
          )
        }
      } else {
        reject(unknownOutcome())
      }
    })
    message.setTimeout(118_000, () => message.destroy())
    message.end(body)
  })
}

const reply = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'])

async function dispatch({ id, method, params, jsonrpc }) {
  if (id === undefined) {
    if (jsonrpc === '2.0' && method === 'notifications/cancelled') {
      active.get(params?.requestId)?.abort()
    }
    return
  }
  if (jsonrpc !== '2.0' || typeof method !== 'string') {
    reply({ id, error: { code: -32600, message: 'Invalid request' } })
    return
  }
  if (method === 'initialize') {
    const protocolVersion = versions.has(params?.protocolVersion)
      ? params.protocolVersion
      : '2025-11-25'
    reply({
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'notebook', version: '0.1.0' },
        instructions:
          'Use list_notebooks to discover connected notebooks. Pass its notebookId to every notebook operation.'
      }
    })
  } else if (method === 'ping' || method === 'tools/list') {
    reply({ id, result: method === 'ping' ? {} : { tools } })
  } else if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments ?? {}
    if (!validateTool(name, args)) {
      reply({ id, error: { code: -32602, message: 'Invalid notebook tool or arguments' } })
      return
    }
    const controller = new AbortController()
    active.set(id, controller)
    try {
      const result = await callWorker(name, args, controller.signal)
      if (controller.signal.aborted) {
        return
      }
      reply({
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result
        }
      })
    } catch (error) {
      if (!controller.signal.aborted) {
        reply({ id, result: { content: [{ type: 'text', text: error.message }], isError: true } })
      }
    } finally {
      active.delete(id)
    }
  } else {
    reply({ id, error: { code: -32601, message: 'Method not found' } })
  }
}

const input = createInterface({ input: process.stdin })
input.on('close', () => {
  for (const controller of active.values()) {
    controller.abort()
  }
})
input.on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    reply({ id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  if (message && typeof message === 'object' && !Array.isArray(message)) {
    void dispatch(message)
  } else {
    reply({ id: null, error: { code: -32600, message: 'Invalid request' } })
  }
})
