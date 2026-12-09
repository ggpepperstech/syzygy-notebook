# Syzygy Notebook

<img src="icon.png" alt="Syzygy Notebook icon" width="96" height="96">

Syzygy Notebook adds an optional `.ipynb` editor to Orca desktop. Open a notebook and select **Syzygy Notebook** from the editor view toggle. Each mounted Syzygy Notebook editor has its own live Orca buffer and persistent Python kernel. The user and agent share that editor's kernel.

## Local development load

Use Orca 1.4.276 or newer with isolated plugin frames, Node.js 22 or newer, and a local Python interpreter with `ipykernel`. The bridge uses authenticated named pipes on native Windows and private Unix sockets on Linux and macOS. The development folder includes its browser bundle and needs no package installation to load.

Version 0.1 supports in-place development loading only. Use `orca plugin dev load` for this folder. Orca's managed installer copies the worker into its version store and passes the manifest's stdio command and arguments through unchanged. A configured manifest still starts the source adapter, whose socket lookup is specific to the source folder. Managed installation needs Orca to resolve the adapter entry against the active plugin root and supply the resolved path to the local stdio launch.

1. Run `node configure.mjs` from the project root before the first load. This writes the `notebook` MCP contribution into your working copy of `orca-plugin.json` with absolute paths to your Node executable and the adapter, so Orca can launch it from any working directory. Keep this machine-specific change local and rerun the command after moving the checkout or changing Node installations.
2. Run `orca plugin validate .` and `orca plugin dev load .` from this directory using your Orca CLI. Review and approve the development plugin when Orca presents the grant. Wait for the server to appear under **From plugins** in **Settings → MCP servers** and check the name Orca assigned it. Enable it for your agent and workspace there.
3. Set **Python executable** in Syzygy Notebook's plugin settings to the interpreter that has `ipykernel`. A blank setting uses `python` on Windows and `python3` on Linux and macOS. To use a Windows virtual environment, enter the full path to its `Scripts\python.exe`. The kernel starts in your home directory because the editor API gives the frame the buffer without a filesystem path.
4. Open `demo.ipynb` in **Syzygy Notebook**. Run the first cell in the editor, select **Connect agent**, and start a fresh local Orca agent session that supports MCP.

**Connect agent** allows local clients of the MCP bridge to read, change, and execute cells in that notebook. Call `list_notebooks` to discover connected sessions. The first eight characters of each `notebookId` match the ID shown next to **Agent connected** in the editor. Pass the full ID to `read_notebook`, `edit_cell`, `insert_cell`, `run_cell`, and `get_cell_outputs`. Orca focus has no effect on routing. **Disconnect agent** revokes that session's tool access and keeps its editor kernel available. A cell already executing may still finish and update its live buffer.

Use `read_cell` to get the full source of a target cell before editing. If the response includes `nextCursor`, pass it back as `cursor` with the same notebook and cell IDs and concatenate the source chunks in order. Each response includes `sourceHash`, the SHA-256 of the full cell source. `edit_cell` and `run_cell` still take the full source as `expectedSource`.

Disconnect, request expiry and MCP cancellation stop requests that are still waiting for permission to write or for the kernel to be ready. If Orca already authorized the write or submitted Python before the request stopped, the change or execution may have taken effect. Inspect the notebook before retrying an unknown outcome. A client that stops waiting without sending cancellation or closing its transport may leave the worker waiting until its own deadline.

Supply a unique `operationId` for each intended `insert_cell` and reuse it only for retries of that insert. The inserted cell keeps an ID derived from the operation ID, so a retry cannot add a second copy while that ID is present, even after reopening. If the cell was removed or its ID was changed, inspect the notebook before retrying.

`run_cell` reports `execution: "executed"` after Python finishes and returns the run's text and execution count. The Python `status` is `ok` or `error`. The separate `attachment.status` can be `attached`, `not_attached`, or `unknown` if Orca did not confirm the write. A changed source or competing output can leave the run's output unattached and the newer cell intact. Use the returned output in that case. Retrying to attach the output would run the Python again. The running cell is read-only in its editor frame while other cells remain editable.

The public custom editor API gives the plugin an editor session and buffer text, with no file name or worktree identity. The MCP contribution declares a local command and arguments, with no authenticated worktree identity for the caller. Clicking **Connect agent** makes that notebook accessible to local clients of the bridge under your OS user, including clients in other worktrees. On Windows the bridge keeps its pipe credential in the user's local application data folder. Connect only while you want that access.

### Keep multiple sessions open

Open each notebook in a **separate split pane** and keep it selected in that pane. You can work in another pane while a run completes and writes its outputs to the original live buffer. Save through Orca when you want to write the buffer to disk.

Orca mounts only the selected editor in each tab group. Switching tabs within the same group, switching the editor view, or closing its tab unmounts the frame and ends that session. The worker uses a liveness check for discovery and a 90-second lease to clean up a kernel if the frame's close notification gets lost. Reopening the editor starts a new session with a new ID and a fresh kernel. Keeping same-group background tabs live would require Orca to retain their custom editor frames or expose a document API that survives unmount.

Syzygy Notebook keeps a local copy of each pending cell draft as you type, including drafts that conflict with a newer cell source. If a frame closes before the edit reaches Orca, open **Saved cell drafts** in any Syzygy Notebook editor in the same Orca profile. Compare the cell ID and source with the intended notebook, then copy the text manually. The public editor API has no stable notebook ID, and copies can share the same cell IDs, so recovery never applies a draft automatically. Orca's live buffer still contains the competing source.

Draft copies are stored in plain text in the plugin's isolated browser storage. A copy is removed when Orca accepts the source or you discard the draft. After reopening, use **Discard copy** once you have recovered the text or no longer need it. If storage is unavailable or full, the editor warns that the latest draft may be lost on teardown. Clearing the plugin's browser data removes saved copies.

## Smoke test

- Run the `define` cell in the editor. Connect the notebook, get its ID from `list_notebooks`, and pass that ID to `read_notebook` for the current cell sources. Pass the returned source as `expectedSource` to `run_cell` on `consume`. The editor, `run_cell`, and `get_cell_outputs` should all show `42`.
- Type in the Markdown cell and use `edit_cell` on `consume` with its current source. Both changes should appear and the tab should be dirty. Using the old source again should return a conflict. The disk file changes only when saved through Orca.
- Use `insert_cell` with a unique `operationId` to add a code or Markdown cell after a specified ID, or omit `afterCellId` to append. Retry with the same arguments and confirm that the returned cell ID and cell count stay the same. Read pages using `nextAfterCellId` when present.
- Open a second copy in another split pane and connect it. Both IDs should appear in `list_notebooks`. Give `shared_value` a different value in the second notebook's `define` cell and run it. In the first notebook, add a delay before printing `shared_value`, run the cell through MCP, and work in the second pane while it runs. Verify both outputs and check that the files on disk stay unchanged. Disconnect or close the first notebook while the second runs. Reopen the first and reconnect it, then confirm its old ID is rejected and the second kernel still has its original state.

Python and Markdown editing use Orca's editor typography and syntax colors from its Markdown preview. Enter or double-click a Markdown cell to edit its source, and Escape returns to the rendered cell. In Python, Tab inserts four spaces, Enter carries indentation forward, Cmd/Ctrl+Enter runs in place, and Shift+Enter runs and advances focus. Existing notebook metadata, cell metadata, attachments and output bundles survive source edits. Old or duplicate cell IDs are repaired in the live buffer and persist on save.

Completed outputs support plain text, sanitized Markdown, PNG, JPEG, WebP and GIF. Markdown links and external or attached images in Markdown are displayed as text. Raw HTML, SVG, widgets, live display updates and streaming are outside the prototype. The MCP output tool returns text. Running a cell replaces that cell's outputs and is capped at 16,384 source characters and 512 KiB of accumulated output. The editor only renders stored raster outputs whose encoded payload is at most 2 MiB. The bridge integration test runs with `node --test`. The native Windows desktop smoke test is still pending. Browser, mobile and remote hosts are outside verification scope.

## Editor bundle

Orca's built-in notebook uses a Monaco setup with Vite-specific worker imports, editor model state, framework context, and app-private modules. The public plugin frame serves relative files. Its CSP allows local scripts and local or blob workers within the isolated guest. It does not provide the host's Monaco instance, npm module resolution, or Vite worker transforms. The pinned Monaco spike for the editor API and two language registrations produced 3,715,489 bytes of minified JavaScript and 304,998 bytes of CSS before any workers. These fit the compiled asset budget, but a Monaco port would require its own worker, CSS and font packaging. The included 104 KB browser bundle reuses Lowlight's Python and Markdown grammars, Marked and DOMPurify. The textarea retains browser editing and undo behavior. Monaco completion, model-backed undo across external replacements, find widgets, and selection helpers are outside the prototype.

After changing `rendering-vendor.mjs`, rebuild the checked-in browser bundle from the Syzygy Notebook project root.

```sh
npm ci
npm run build
```

## Provenance

Syzygy Notebook began as the untracked `examples/plugins/notebook-mcp` plugin in the Orca worktree on branch `ggpepperstech/notebook-mcp-plugin` at `708c68374539989dcc3644d6ba936d48102d4d46`. The initial import includes the working-copy fixes. The plugin ID `notebook-mcp`, editor ID `notebook`, and MCP server and tool names retain their original values.

The MIT notice in [LICENSE](LICENSE) covers portions copied or adapted from Orca at that commit.

| Plugin source                                        | Orca source                                                                                                                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `parse.ts`                                           | `src/renderer/src/components/editor/notebook/document/ipynb-parse.ts`                                                                                                                                                    |
| `cell-mutations.ts`                                  | `src/renderer/src/components/editor/notebook/document/ipynb-cell-mutations.ts`                                                                                                                                           |
| `source-drafts.ts`                                   | `src/renderer/src/components/editor/notebook/document/ipynb-source-drafts.ts`                                                                                                                                            |
| `uuid.ts`                                            | `src/shared/identifiers/non-secure-context-uuid.ts`                                                                                                                                                                      |
| `kernel-bridge.py`                                   | `resources/notebook/kernel-bridge.py`                                                                                                                                                                                    |
| `cells-view.ts`, `cell-source.ts`, `editor-style.ts` | Notebook layout, execution gutter, source focus and keyboard behavior from `IpynbViewer.tsx`, `IpynbCellToolbar.tsx` and `IpynbCellEditor.tsx`. Syntax color values from `src/renderer/src/assets/markdown-preview.css`. |
| `cell-outputs.ts`, `mime-value.ts`                   | Display priority, text/error handling and data URL conversion from `IpynbCellOutputs.tsx` and `ipynb-mime-value.ts`.                                                                                                     |

The bundled third-party notices are in [licenses](licenses).
