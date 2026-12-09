import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const path = new URL('./orca-plugin.json', import.meta.url)
const manifest = JSON.parse(await readFile(path, 'utf8'))
manifest.contributes.mcpServers = [
  {
    name: 'notebook',
    command: process.execPath,
    args: [fileURLToPath(new URL('./mcp.mjs', import.meta.url))]
  }
]
await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`)
