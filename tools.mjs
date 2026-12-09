const id = { type: 'string', minLength: 1, maxLength: 64 }
const source = { type: 'string', maxLength: 16384 }
const notebookId = id
const cellId = id
const expectedSource = source
const schema = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false
})
const kind = { type: 'string', enum: ['code', 'markdown'] }
export const tools = [
  {
    name: 'list_notebooks',
    description: 'List live notebook sessions that the user connected to the agent.',
    inputSchema: schema({})
  },
  {
    name: 'read_notebook',
    description:
      'Read a live notebook by notebookId from list_notebooks. If nextAfterCellId is present, use it as afterCellId with the same notebookId. Oversized cells have sourceTooLarge and a short sourcePreview. Only full source can be used as expectedSource.',
    inputSchema: schema({ notebookId, afterCellId: id }, ['notebookId'])
  },
  {
    name: 'read_cell',
    description:
      'Read one cell by its ID before editing it. If nextCursor is present, pass it as cursor with the same notebook and cell IDs. Join the source chunks until there is no nextCursor. sourceHash is the SHA-256 of the full cell source. If the cell changes during the read, restart without a cursor.',
    inputSchema: schema(
      { notebookId, cellId, cursor: { type: 'string', minLength: 1, maxLength: 80 } },
      ['notebookId', 'cellId']
    )
  },
  {
    name: 'insert_cell',
    description:
      'Insert a cell after a stable cell ID. Omit afterCellId to append. Use a new operationId for each intended insert and reuse it when retrying that insert.',
    inputSchema: schema({ notebookId, afterCellId: id, kind, source, operationId: id }, [
      'notebookId',
      'kind',
      'source',
      'operationId'
    ])
  },
  {
    name: 'edit_cell',
    description:
      'Replace the source of a cell. Use read_cell to read the target first and pass its exact full source as expectedSource.',
    inputSchema: schema({ notebookId, cellId, expectedSource, source })
  },
  {
    name: 'run_cell',
    description:
      'Run one existing Python cell and return its text output. Pass its exact full source as expectedSource. An executed result may report that output was not attached. Use the returned output and do not retry solely because attachment failed.',
    inputSchema: schema({ notebookId, cellId, expectedSource })
  },
  {
    name: 'get_cell_outputs',
    description: 'Read the current text outputs and execution count of a cell.',
    inputSchema: schema({ notebookId, cellId })
  }
]

export function validateTool(name, args) {
  const tool = tools.find((candidate) => candidate.name === name)
  if (!tool || !args || typeof args !== 'object' || Array.isArray(args)) {
    return false
  }
  const { properties, required } = tool.inputSchema
  return (
    required.every((key) => Object.hasOwn(args, key)) &&
    Object.entries(args).every(([key, value]) => {
      if (!Object.hasOwn(properties, key) || typeof value !== 'string') {
        return false
      }
      const rule = properties[key]
      return (
        value.length >= (rule.minLength ?? 0) &&
        value.length <= (rule.maxLength ?? Infinity) &&
        (!rule.enum || rule.enum.includes(value))
      )
    })
  )
}
