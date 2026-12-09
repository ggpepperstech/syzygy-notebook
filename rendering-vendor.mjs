import DOMPurify from 'dompurify'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import { createLowlight } from 'lowlight'
import { Marked } from 'marked'

const highlighter = createLowlight({ markdown, python })
const parser = new Marked({
  renderer: {
    html({ text }) {
      return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    },
    image({ text }) {
      return this.parser.parseInline([{ type: 'text', raw: text, text, escaped: false }])
    },
    link({ tokens }) {
      return this.parser.parseInline(tokens)
    }
  }
})

export function highlightSource(language, source) {
  return highlighter.highlight(language, source).children
}

export function parseMarkdown(source) {
  return DOMPurify.sanitize(parser.parse(source), {
    ALLOWED_TAGS: [
      'a',
      'blockquote',
      'br',
      'code',
      'del',
      'em',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'hr',
      'li',
      'ol',
      'p',
      'pre',
      'strong',
      'table',
      'tbody',
      'td',
      'th',
      'thead',
      'tr',
      'ul'
    ],
    ALLOWED_ATTR: ['start'],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  })
}
