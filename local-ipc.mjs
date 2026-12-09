import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const windows = process.platform === 'win32'
const pluginPath = windows ? realpathSync.native(import.meta.dirname) : realpathSync(import.meta.dirname)
const key = createHash('sha256')
  .update(pluginPath)
  .digest('hex')
  .slice(0, 16)

export const MAX_MESSAGE = 768 * 1024
export const WINDOWS_PIPE_PREFIX = '\\\\.\\pipe\\syzygy-notebook-'

export function runtimePaths() {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const directory = windows
    ? join(localAppData, 'Syzygy Notebook')
    : join(homedir(), '.orca-notebook-mcp')
  if (!isAbsolute(directory)) {
    throw new Error('Syzygy Notebook requires an absolute user data directory.')
  }
  mkdirSync(directory, { mode: 0o700, recursive: true })
  const info = lstatSync(directory)
  if (
    !info.isDirectory() ||
    (!windows && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
  ) {
    throw new Error('Syzygy Notebook requires its runtime directory to be private to your user.')
  }
  return { directory, locator: join(directory, `${key}.json`) }
}

export async function publishSocket(locator, endpoint) {
  const temporary = `${locator}.${randomUUID()}`
  try {
    await writeFile(temporary, JSON.stringify(endpoint), { mode: 0o600, flag: 'wx' })
    await rename(temporary, locator)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function readConnection() {
  const { directory, locator } = runtimePaths()
  const endpoint = JSON.parse(await readFile(locator, 'utf8'))
  if (windows) {
    const { socketPath, token } = endpoint ?? {}
    if (
      typeof socketPath === 'string' &&
      socketPath.startsWith(WINDOWS_PIPE_PREFIX) &&
      /^[a-f0-9]{32}$/.test(socketPath.slice(WINDOWS_PIPE_PREFIX.length)) &&
      typeof token === 'string' &&
      /^[a-f0-9]{64}$/.test(token)
    ) {
      return { socketPath, headers: { Authorization: `Bearer ${token}` } }
    }
  } else if (typeof endpoint === 'string' && endpoint.startsWith(join(directory, 'n-'))) {
    return { socketPath: endpoint }
  }
  throw new Error('Invalid notebook worker address.')
}

export async function readJson(stream) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > MAX_MESSAGE) {
      throw new Error('Notebook response or request exceeded the prototype size limit.')
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
