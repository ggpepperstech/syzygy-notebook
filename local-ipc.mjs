import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const key = createHash('sha256')
  .update(realpathSync(import.meta.dirname))
  .digest('hex')
  .slice(0, 16)

export const MAX_MESSAGE = 768 * 1024

export function runtimePaths() {
  if (typeof process.getuid !== 'function') {
    throw new Error('Syzygy Notebook requires a local Linux or macOS desktop.')
  }
  const directory = join(homedir(), '.orca-notebook-mcp')
  mkdirSync(directory, { mode: 0o700, recursive: true })
  const info = lstatSync(directory)
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error('Syzygy Notebook requires its runtime directory to be private to your user.')
  }
  return { directory, locator: join(directory, `${key}.json`) }
}

export async function publishSocket(locator, socketPath) {
  const temporary = `${locator}.${randomUUID()}`
  await writeFile(temporary, JSON.stringify(socketPath), { mode: 0o600, flag: 'wx' })
  await rename(temporary, locator)
}

export async function readSocket() {
  const { directory, locator } = runtimePaths()
  const socketPath = JSON.parse(await readFile(locator, 'utf8'))
  if (typeof socketPath !== 'string' || !socketPath.startsWith(join(directory, 'n-'))) {
    throw new Error('Invalid notebook worker address.')
  }
  return socketPath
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
