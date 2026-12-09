import { highlightSource, parseMarkdown } from './dist/rendering.mjs'
import type { IpynbCellKind } from './parse'

const maxHighlightedChars = 32 * 1024

function appendHighlight(parent: HTMLElement, nodes: ReturnType<typeof highlightSource>) {
  for (const node of nodes) {
    if (node.type === 'text') {
      parent.append(node.value)
    } else {
      const span = document.createElement('span')
      span.className = node.properties.className.join(' ')
      appendHighlight(span, node.children)
      parent.append(span)
    }
  }
}

export function renderMarkdown(source: string): DocumentFragment {
  const fragment = document.createDocumentFragment()
  if (source.length <= 256 * 1024) {
    return parseMarkdown(source)
  }
  const text = document.createElement('pre')
  text.textContent = source
  fragment.append(text)
  return fragment
}

export function createCellSource(
  wrapper: HTMLElement,
  change: (source: string) => void,
  flush: () => void
) {
  const preview = wrapper.querySelector<HTMLElement>('.markdown-preview')!
  const editor = wrapper.querySelector<HTMLElement>('.source-editor')!
  const highlight = wrapper.querySelector<HTMLPreElement>('.source-highlight')!
  const input = wrapper.querySelector<HTMLTextAreaElement>('textarea')!
  let syntax: 'python' | 'markdown' | undefined
  let active = false
  let previousHighlight = ''
  let previousSyntax: typeof syntax
  let previousPreview: string | undefined

  function syncScroll() {
    highlight.scrollTop = input.scrollTop
    highlight.scrollLeft = input.scrollLeft
  }

  function paint() {
    const source = input.value
    const language = syntax
    const highlighted = language !== undefined && source.length <= maxHighlightedChars
    if (highlighted && (previousHighlight !== source || previousSyntax !== syntax)) {
      highlight.replaceChildren()
      appendHighlight(highlight, highlightSource(language, source))
      highlight.append('\n')
      previousHighlight = source
      previousSyntax = syntax
    }
    highlight.hidden = !highlighted
    editor.toggleAttribute('data-highlighted', highlighted)
    syncScroll()

    const showPreview = syntax === 'markdown' && !active
    preview.hidden = !showPreview
    editor.hidden = showPreview
    if (showPreview && previousPreview !== source) {
      preview.replaceChildren(source.trim() ? renderMarkdown(source) : 'Edit Markdown')
      previousPreview = source
    }
  }

  function activate() {
    if (!input.readOnly) {
      active = true
      paint()
      input.focus()
    }
  }

  preview.addEventListener('dblclick', activate)
  preview.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      activate()
    }
  })
  input.addEventListener('input', () => {
    change(input.value)
    paint()
  })
  input.addEventListener('scroll', syncScroll)
  input.addEventListener('blur', () => {
    active = false
    paint()
    flush()
  })

  input.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (syntax === 'markdown') {
        active = false
        paint()
        preview.focus()
      } else {
        editor.focus()
      }
      return
    }
    if (syntax !== 'python' || input.readOnly || event.shiftKey) {
      return
    }
    let insertion
    if (event.key === 'Tab') {
      insertion = '    '
    } else if (event.key === 'Enter') {
      const before = input.value.slice(0, input.selectionStart)
      const line = before.slice(before.lastIndexOf('\n') + 1)
      const indent = /^[\t ]*/.exec(line)?.[0] ?? ''
      insertion = `\n${indent}${line.trimEnd().endsWith(':') ? '    ' : ''}`
    } else {
      return
    }
    event.preventDefault()
    // Chromium's insertText retains the textarea's native undo entry.
    if (!document.execCommand('insertText', false, insertion)) {
      input.setRangeText(insertion, input.selectionStart, input.selectionEnd, 'end')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  editor.addEventListener('keydown', (event) => {
    if (event.target === editor && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      input.focus()
    }
  })

  return {
    input,
    update(source: string, kind: IpynbCellKind, language: string, readOnly: boolean) {
      syntax = kind === 'markdown' ? 'markdown' : language === 'python' ? 'python' : undefined
      if (input.value !== source) {
        const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = input
        input.value = source
        if (document.activeElement === input) {
          input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
          input.scrollTop = scrollTop
          input.scrollLeft = scrollLeft
        }
      }
      input.readOnly = readOnly
      input.wrap = kind === 'code' ? 'off' : 'soft'
      editor.toggleAttribute('data-wrap', input.wrap !== 'off')
      preview.setAttribute('aria-disabled', String(readOnly))
      paint()
    }
  }
}
