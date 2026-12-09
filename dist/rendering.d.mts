type HighlightNode =
  | { type: 'text'; value: string }
  | { type: 'element'; properties: { className: string[] }; children: HighlightNode[] }

export function highlightSource(language: 'markdown' | 'python', source: string): HighlightNode[]
export function parseMarkdown(source: string): DocumentFragment
