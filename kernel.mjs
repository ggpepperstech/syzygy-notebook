import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./kernel-bridge.py', import.meta.url))
const maxOutputBytes = 512 * 1024

export async function waitForRequest(work, signal) {
  if (!signal) {
    return work
  }
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    if (signal.aborted) {
      abort()
    } else {
      signal.addEventListener('abort', abort, { once: true })
    }
  })
  try {
    return await Promise.race([cancelled, work])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export function startKernel(python) {
  const child = spawn(python, ['-u', script], {
    cwd: homedir(),
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true
  })
  const lines = createInterface({ input: child.stdout })
  let operation
  let closed = false

  function stop() {
    child.stdin.end()
    setTimeout(() => child.kill(), 5000).unref()
  }

  function frame(op, timeout) {
    if (closed) {
      return Promise.reject(
        new Error('Python kernel stopped. Run the cell again to start a new kernel.')
      )
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        fail('Python kernel timed out and was stopped.')
        stop()
      }, timeout)
      operation = { op, resolve, reject, timer, outputs: [], bytes: 0, clearNext: false }
    })
  }

  function fail(message) {
    closed = true
    clearTimeout(operation?.timer)
    operation?.reject(new Error(message))
    operation = undefined
  }

  const ready = frame('ready', 65_000)
  void ready.catch(() => {})
  child.on('error', () =>
    fail('Could not start Python. Check the Syzygy Notebook Python executable setting.')
  )
  child.stdin.on('error', () => fail('Python kernel command pipe closed.'))
  child.on('exit', () => fail('Python kernel exited.'))
  lines.on('line', (line) => {
    const current = operation
    if (!current) {
      return
    }
    let message
    try {
      message = JSON.parse(line)
    } catch {
      fail('Python kernel sent an invalid frame.')
      stop()
      return
    }
    if (message.type === 'missing') {
      fail('Install ipykernel in the interpreter selected in Syzygy Notebook settings.')
    } else if (message.type === current.op) {
      clearTimeout(current.timer)
      operation = undefined
      current.resolve({
        outputs: current.outputs,
        executionCount: message.execution_count ?? null,
        status: message.status
      })
    } else if (current.op === 'done') {
      collectOutput(current, message.type, message.content)
    }
  })

  return {
    async run(code, signal, beforeSubmit) {
      await waitForRequest(ready, signal)
      if (closed) {
        throw new Error('Python kernel stopped. Run the cell again to start a new kernel.')
      }
      beforeSubmit?.()
      const result = frame('done', 45_000)
      child.stdin.write(`${JSON.stringify({ op: 'execute', code })}\n`)
      return result
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
        return
      }
      const exited = once(child, 'exit')
      fail('Notebook session ended.')
      stop()
      await exited
    }
  }
}

function collectOutput(run, type, content) {
  if (type === 'clear_output') {
    run.clearNext = content.wait === true
    if (!run.clearNext) {
      run.outputs = []
      run.bytes = 0
    }
    return
  }
  let output
  if (type === 'stream') {
    output = { output_type: type, name: content.name, text: content.text }
  } else if (type === 'error') {
    output = {
      output_type: type,
      ename: content.ename,
      evalue: content.evalue,
      traceback: content.traceback
    }
  } else if (type === 'display_data' || type === 'execute_result') {
    const data =
      Object.keys(content.data).length > 0
        ? content.data
        : { 'text/plain': '[Rich output omitted]' }
    output = {
      output_type: type,
      data,
      metadata: content.metadata,
      ...(type === 'execute_result' ? { execution_count: content.execution_count } : {})
    }
  }
  if (!output) {
    return
  }
  if (run.clearNext) {
    run.clearNext = false
    run.outputs = []
    run.bytes = 0
  }
  if (run.bytes > maxOutputBytes) {
    return
  }
  run.bytes += Buffer.byteLength(JSON.stringify(output))
  if (run.bytes <= maxOutputBytes) {
    const last = run.outputs.at(-1)
    if (type === 'stream' && last?.output_type === 'stream' && last.name === output.name) {
      last.text += output.text
    } else {
      run.outputs.push(output)
    }
  } else {
    run.outputs.push({ output_type: 'stream', name: 'stderr', text: 'Output truncated.\n' })
  }
}
