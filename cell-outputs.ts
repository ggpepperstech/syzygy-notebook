import { renderMarkdown } from './cell-source'
import { ipynbImageDataUri, ipynbMimeValueText } from './mime-value'
import type { IpynbCell, IpynbOutput, IpynbOutputItem } from './parse'

function stripTerminalColor(text: string): string {
  // oxlint-disable-next-line no-control-regex -- Notebook streams may carry terminal colors.
  return text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
}

function textFor(output: IpynbOutput): string {
  if (output.kind === 'stream') {
    return stripTerminalColor(output.text)
  }
  if (output.kind === 'error') {
    return stripTerminalColor(output.traceback || `${output.name}: ${output.message}`)
  }
  const item =
    output.items.find(({ mime }) => mime === 'text/plain') ??
    output.items.find(({ mime }) => mime === 'text/markdown')
  return item ? ipynbMimeValueText(item.value) : '[Rich output]'
}

export function summarizeCellOutputs(cell: Pick<IpynbCell, 'id' | 'executionCount' | 'outputs'>) {
  const text = cell.outputs.map(textFor).join('\n')
  return {
    cellId: cell.id,
    executionCount: cell.executionCount,
    text: text.slice(0, 12 * 1024),
    truncated: text.length > 12 * 1024
  }
}

function displayItem(item: IpynbOutputItem): HTMLElement | undefined {
  const uri = ipynbImageDataUri(item)
  if (uri) {
    const image = document.createElement('img')
    image.src = uri
    image.alt = `Notebook output (${item.mime})`
    image.decoding = 'async'
    image.addEventListener(
      'error',
      () => {
        const fallback = document.createElement('pre')
        fallback.textContent = `Could not render ${item.mime} output.`
        image.replaceWith(fallback)
      },
      { once: true }
    )
    return image
  }
  if (item.mime === 'text/markdown') {
    const markdown = document.createElement('div')
    markdown.className = 'markdown-body'
    markdown.append(renderMarkdown(ipynbMimeValueText(item.value)))
    return markdown
  }
}

function bestDisplay(items: IpynbOutputItem[]) {
  for (const item of items) {
    const rendered = displayItem(item)
    if (rendered) {
      return rendered
    }
  }
}

export function renderCellOutputs(container: HTMLElement, outputs: IpynbOutput[]) {
  const rendered = document.createDocumentFragment()
  for (const output of outputs) {
    const rich = output.kind === 'display' ? bestDisplay(output.items) : undefined
    if (rich) {
      rendered.append(rich)
      continue
    }
    const text = textFor(output)
    if (text) {
      const code = document.createElement('pre')
      code.textContent = text
      code.toggleAttribute(
        'data-error',
        output.kind === 'error' || (output.kind === 'stream' && output.name === 'stderr')
      )
      rendered.append(code)
    }
  }
  container.replaceChildren(rendered)
  container.hidden = container.childElementCount === 0
}
