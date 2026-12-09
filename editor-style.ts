import type { EditorTypography } from './editor-api'

export function applyTypography(typography: EditorTypography) {
  const root = document.documentElement.style
  root.setProperty('--notebook-editor-family', typography.cssFontFamily)
  root.setProperty('--notebook-editor-size', `${typography.fontSize}px`)
  root.setProperty('--notebook-editor-weight', typography.fontWeight)
  root.setProperty(
    '--notebook-editor-line',
    typography.lineHeight > 0 ? `${typography.lineHeight}px` : '1.5'
  )
}

export const styles = `
  :root { color: var(--orca-foreground); background: var(--orca-background); font: 14px var(--orca-font-sans); }
  :root.dark { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; }
  header { position: sticky; top: 0; z-index: 1; min-height: 42px; display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 8px 16px; border-bottom: 1px solid var(--orca-border); color: var(--orca-muted-foreground); background: var(--orca-background); font-size: 12px; }
  header strong { color: var(--orca-foreground); font-weight: 500; }
  .actions { margin-inline-start: auto; display: flex; align-items: center; gap: 8px; }
  main { max-width: 980px; margin-inline: auto; padding: 20px 20px 20px 8px; display: grid; gap: 8px; }
  section { display: grid; grid-template-columns: 48px minmax(0, 1fr); gap: 8px; padding-block: 6px; }
  .gutter { display: flex; flex-direction: column; align-items: center; gap: 2px; padding-top: 4px; color: var(--orca-muted-foreground); font: 11px/20px var(--orca-font-mono); }
  .gutter + div { grid-column: 2; min-width: 0; }
  .label { display: block; margin-bottom: 4px; color: var(--orca-muted-foreground); font-size: 12px; }
  .label[data-code] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  [hidden] { display: none !important; }
  .source-editor { position: relative; border: 1px solid var(--orca-border); border-radius: calc(var(--orca-radius) - 2px); background: color-mix(in srgb, var(--orca-muted) 60%, var(--orca-background)); }
  .source-editor:focus-within { border-color: var(--orca-ring); }
  .source-editor textarea, .source-highlight { display: block; box-sizing: border-box; margin: 0; padding: 4px 12px; border: 0; font-family: var(--notebook-editor-family, var(--orca-font-mono)); font-size: var(--notebook-editor-size, 13px); line-height: var(--notebook-editor-line, 20px); font-weight: var(--notebook-editor-weight, 400); font-variant-ligatures: none; letter-spacing: 0; tab-size: 4; scrollbar-gutter: stable; scrollbar-width: thin; scrollbar-color: var(--orca-border) transparent; white-space: pre; }
  .source-editor[data-wrap] :is(textarea, .source-highlight) { white-space: pre-wrap; overflow-wrap: break-word; }
  .source-editor textarea { position: relative; width: 100%; min-height: 28px; max-height: min(50vh, 420px); resize: none; overflow: auto; field-sizing: content; background: transparent; color: var(--orca-foreground); outline: none; }
  .source-editor[data-highlighted] textarea { color: transparent; caret-color: var(--orca-foreground); }
  .source-editor textarea::selection { color: var(--orca-accent-foreground); background: var(--orca-accent); }
  .source-highlight { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  @media (forced-colors: active) {
    .source-editor[data-highlighted] textarea { color: CanvasText; }
    .source-highlight { display: none; }
  }
  .markdown-preview { min-height: 32px; padding: 4px 12px; border-radius: calc(var(--orca-radius) - 2px); cursor: text; }
  .markdown-body { overflow-wrap: anywhere; line-height: 1.55; }
  .markdown-body > :first-child { margin-top: 0; }
  .markdown-body > :last-child { margin-bottom: 0; }
  .markdown-body :is(h1, h2, h3, h4, h5, h6) { margin: 1em 0 .45em; line-height: 1.3; }
  .markdown-body h1 { font-size: 1.5em; }
  .markdown-body h2 { font-size: 1.25em; }
  .markdown-body h3 { font-size: 1.125em; }
  .markdown-body :is(h4, h5, h6) { font-size: 1em; }
  .markdown-body p { margin: 0 0 .65em; }
  .markdown-body blockquote { margin-inline: 0; padding-inline: 12px; border-inline-start: 3px solid var(--orca-border); color: var(--orca-muted-foreground); }
  .markdown-body code { font-family: var(--orca-font-mono); background: var(--orca-muted); }
  .markdown-body table { border-collapse: collapse; }
  .markdown-body :is(td, th) { border: 1px solid var(--orca-border); padding: 4px 8px; }
  .source-highlight .hljs-comment, .source-highlight .hljs-quote { color: var(--orca-muted-foreground); }
  .source-highlight :is(.hljs-keyword, .hljs-selector-tag) { color: #cf222e; }
  .source-highlight :is(.hljs-string, .hljs-regexp) { color: #0a3069; }
  .source-highlight :is(.hljs-number, .hljs-literal, .hljs-built_in) { color: #0550ae; }
  .source-highlight :is(.hljs-title, .hljs-section) { color: #8250df; }
  .dark .source-highlight :is(.hljs-keyword, .hljs-selector-tag) { color: #ff7b72; }
  .dark .source-highlight :is(.hljs-string, .hljs-regexp) { color: #a5d6ff; }
  .dark .source-highlight :is(.hljs-number, .hljs-literal) { color: #79c0ff; }
  .dark .source-highlight .hljs-built_in { color: #ffa657; }
  .dark .source-highlight :is(.hljs-title, .hljs-section) { color: #d2a8ff; }
  .source-highlight :is(.hljs-emphasis, .hljs-strong, .hljs-bullet, .hljs-code) { text-decoration: underline; text-decoration-color: var(--orca-muted-foreground); }
  button { min-height: 24px; padding: 2px 8px; border: 1px solid var(--orca-border); border-radius: calc(var(--orca-radius) - 2px); color: var(--orca-foreground); background: var(--orca-background); font: 500 12px var(--orca-font-sans); cursor: pointer; }
  button:hover:not(:disabled) { background: var(--orca-accent); color: var(--orca-accent-foreground); }
  button:disabled { opacity: .5; cursor: default; }
  .gutter button { border-color: transparent; }
  :is(.markdown-preview, .source-editor, button, summary, .recovered-drafts textarea):focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
  .cell-outputs { display: grid; gap: 4px; padding-top: 8px; }
  .cell-outputs > .markdown-body { padding: 4px 12px; }
  .cell-outputs img { max-width: calc(100% - 12px); max-height: 520px; margin-inline-start: 12px; object-fit: contain; }
  .cell-outputs pre, .markdown-preview pre { max-height: 420px; overflow: auto; margin: 0; padding: 8px 12px; background: var(--orca-muted); color: var(--orca-foreground); border-radius: calc(var(--orca-radius) - 2px); font: 13px/20px var(--orca-font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
  #status { min-width: 0; }
  #message, #recovery-warning, .conflict, pre[data-error] { color: var(--orca-destructive); }
  #message, #recovery-warning, #draft-recovery { margin: 8px 16px; font-size: 13px; white-space: pre-wrap; }
  #draft-recovery summary { cursor: pointer; }
  .recovered-drafts > div { margin-block: 8px; }
  .recovered-drafts textarea { display: block; width: 100%; margin-block: 4px; padding: 4px 8px; border: 1px solid var(--orca-border); border-radius: var(--orca-radius); font: inherit; font-family: var(--orca-font-mono); color: var(--orca-foreground); background: var(--orca-background); }
  .conflict { margin-block: 6px; font-size: 12px; }
  .conflict button { margin-inline-start: 6px; }
`
