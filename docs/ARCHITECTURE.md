# paste-as-markdown Architecture

## Purpose

This plugin turns clipboard HTML into clean Markdown for Joplin. It favors predictable output, safe HTML handling, and graceful fallback to plain text when conversion cannot complete reliably.

## High-Level Flow

1. Joplin invokes the plugin's paste command.
2. The paste handler reads clipboard data and plugin settings. If the clipboard holds HTML and the paste options dialog is enabled, the user can adjust the options for this paste or cancel it.
3. If HTML is available, the conversion pipeline:
    - normalizes and sanitizes the HTML,
    - optionally converts pasted images into Joplin resources,
    - converts the cleaned DOM into Markdown,
    - applies light Markdown cleanup.
4. The resulting Markdown is inserted into the editor.
5. If HTML processing fails, the plugin falls back to pasting plain text and notifies the user.

## Main Components

### Entry Point

- `src/index.ts` registers the Joplin command, menus, separate CodeMirror 5 and CodeMirror 6 content scripts, and the paste options dialog, and delegates settings setup to `src/settings.ts`. The dialog's prompt is passed explicitly through the command into the paste handler; if dialog creation fails, a prompt that keeps the saved options is used instead.
- `src/pasteCommand.ts` is the command boundary. It stops before reading or converting clipboard data when `editor.codeView` indicates the unsupported rich text editor.

### Editor Integration

- `src/editor/editorCommands.ts` holds the command names shared between the plugin and its content scripts.
- `src/editor/contentScripts/codeMirror6.ts` and `src/editor/contentScripts/codeMirror5.ts` register those commands in the CodeMirror 6 and legacy editors respectively; each ignores the other's editor. They expose a shared insertion command and track recent editor `contextmenu` events via `src/editor/contentScripts/contextMenuOrigin.ts`, a single-use marker with a short grace period.
- `src/editor/editorIntegration.ts` is the plugin-side wrapper for those commands. Insertion falls back to Joplin's `insertText` when the content script is unavailable. The context-menu filter first checks Joplin's `editor.codeView` setting to exclude rich text mode, then consumes the marker to distinguish the Markdown editor from its viewer.

### Settings

- `src/settings.ts` owns setting keys, paste-option defaults and labels, Joplin settings registration, and loading raw values into validated `PasteSettings` (the `PasteOptions` plus the show-dialog flag).
- Defaulting happens only at this boundary; the rest of the pipeline requires complete, already-resolved options.

### Paste Options Dialog

- `src/dialog/pasteOptionsDialog.ts` creates the optional per-paste dialog once at startup and returns a `PasteOptionsPrompt`. It renders a form pre-filled from the saved options and parses the submitted form data back into `PasteOptions`; Cancel resolves to `null`, as does a prompt made while the dialog is already open (Joplin errors on a second `open`), so the overlapping paste is skipped. Unchecked and disabled checkboxes are absent from form data and read as `false`.
- `src/dialog/webview/` holds the dialog's plain JS and CSS, copied into `dist` as-is. The script disables checkboxes marked `data-requires` while their prerequisite is unchecked (resource conversion requires images) and blocks native form submission. Listeners are delegated from `document` because the form HTML is replaced before each paste.

### Paste Orchestration

- `src/pasteHandler.ts` coordinates the end-to-end paste flow.
- HTML pastes capture plain text for fallback before opening the options dialog. Fallback paths use that snapshot without re-reading the clipboard; an empty or unreadable snapshot disables fallback without blocking HTML conversion.
- It reads clipboard content, loads resolved options from `src/settings.ts` (consulting the options prompt only for HTML pastes with the dialog enabled; a cancelled dialog ends the paste with a distinct `{ cancelled: true }` result rather than a failure), detects a clipboard source discriminant such as `google-docs`, builds the shared pass context, calls the conversion pipeline, inserts the result through the active Markdown editor's content-script command, and manages user-facing fallback behavior.
- `src/pasteConversion.ts` exposes `convertHtmlToMarkdown`, composing HTML processing with DOM-to-Markdown conversion and returning Markdown alongside resource metadata. Both `convertHtmlToMarkdown` and `processHtml` require complete paste options and an explicit pass context.

### HTML Processing

- `src/html/processHtml.ts` owns the HTML preparation stage.
- It wraps orphaned table fragments before parsing clipboard HTML, runs pre-sanitize passes, sanitizes the result, runs post-sanitize passes, optionally converts images, and then runs post-image passes before returning a safe DOM subtree and resource metadata for Markdown conversion.
- HTML is parsed exactly once. The parsed body is handed to DOMPurify directly with `RETURN_DOM` (requires DOMPurify ≥ 3.5.1, which accepts a `<body>` root), and the sanitized body flows straight into the post-sanitize passes and Turndown. Nothing is serialized and re-parsed, so the tree DOMPurify checked is the tree that gets converted. Because the parser never re-normalizes the sanitized tree, content that stripped tags would strand in invalid positions must be relocated by a pre-sanitize pass.
- `src/html/sanitize.ts` applies the DOMPurify configuration and hook-based element restrictions that cannot be expressed by tag and attribute allowlists alone. The tag and attribute allowlists themselves live in `src/html/sanitizerConfig.ts`.
- The pass registry under `src/html/passes/` groups passes into those three explicit phases. Passes execute in their declared array order.
- After sanitization, `unwrapPreWrappedTables` removes table-only `<pre>` wrappers before text normalization and literal HTML protection so both passes process captions and cells.
- `src/html/shared/imageSource.ts` defines which image sources Joplin can render (`:/` resources, `data:`, `http(s)://`). The first post-sanitize pass removes all other images (relative paths, `file:`, `blob:`, ...), and resource conversion uses the same classification.
- `src/html/shared/codeText.ts` is the single reader for code block text (`<br>`, block rows, gutters, controls). Pre-sanitize neutralization flattens each `<code>` with it; post-sanitize normalization reuses it to merge multiple `<code>` elements, so content between them is sanitized first. A fragment ending in a block row keeps a `<div>` between the two passes to carry its pending line break.
- `src/html/passContext.ts` holds the default pass context used when no clipboard source discriminant is detected.
- Unexpected pass or pipeline-stage exceptions stop conversion and trigger plain-text fallback; expected per-image conversion failures remain recoverable and are reported alongside the number of resources created.
- The post-image phase is the exception: resources are already created and no pass runs after it, so a failure there is logged and the converted DOM is kept rather than discarding the paste and orphaning those resources.
- The post-image pass moves every converted image out of its link, whatever the `href`. Joplin's editor only renders images alone on their line, so an image that shared its link with other content becomes its own paragraph before the link; an image that was the only content replaces the link in place. Images that failed to convert stay linked.
- Conditional DOM passes handle structural settings. When `forceTightLists` is enabled, they merge adjacent lists and unwrap single paragraphs or task divs. The GFM plugin recognizes direct and wrapped task checkboxes in either mode.

### Markdown Conversion

- `src/markdown/markdownConverter.ts` exposes synchronous `domToMarkdown`, translating a sanitized, fully processed DOM into Markdown without modifying the supplied tree.
- Its caller must supply the body returned by `processHtml` or an equivalent trusted DOM; the converter does not sanitize input, run HTML passes, or create resources. Image inclusion is resolved during sanitization; the converter accepts only the list-indentation option.
- It builds a fresh Turndown pipeline for each paste, applies the GFM plugin, adds a small set of project-specific rules, and performs final Markdown cleanup before returning the result.
- The custom list-item rule applies the configured spaces-or-tabs indentation while preserving the width required for valid nested Markdown.
- `src/markdown/fencedCode.ts` uses a read-only Lezer CST to identify fenced-code ranges so cleanup never changes code contents.

### Resource Conversion

- `src/resources/resourceConverter.ts` handles optional image conversion into Joplin resources.
- `src/resources/fetchWithRetry.ts` retries transient remote image fetch failures (network errors, 408/429/5xx) with exponential backoff.
- This runs as part of HTML processing so Markdown output can reference Joplin-managed images instead of raw external data when that option is enabled.
- Size and timeout limits default to `DEFAULT_RESOURCE_CONVERSION_LIMITS` and are injectable per call, so the caps stay explicit dependencies rather than module-level globals.
- The remote download timeout is a total deadline covering retries, headers and the full body stream.
- Data URLs must declare an `image/*` type; remote downloads must declare one or send no/a generic binary content type. Anything else is rejected before decoding or reading the body.
- `resolveImageType` in `src/resources/imageMime.ts` decides the stored MIME type and extension from content, never from the declared type: raster images must match an allowlisted `file-type` signature (APNG is stored as PNG). SVG has no signature, so it is accepted only when declared as `image/svg+xml` and parsed by `DOMParser` as well-formed XML with an `svg` root in the SVG namespace. This checks XML syntax, not SVG feature validity or sanitization. Unsupported images fail conversion and keep their original `src`.
- The resolved type always sets the file extension; a remote URL only contributes the filename stem.
- Images without a usable URL filename get a fallback stem from `src/resources/resourceTitles.ts`: `pasted-<local YYYY-MM-DD-HHmmss>` shared by the whole paste, with `-2`, `-3`, ... for later fallback images. A stem is used up only when its resource is created, so failed images leave no gaps.

### Shared Infrastructure

- `src/logger.ts` centralizes logging.
- `src/utils.ts` contains shared helpers such as toast notifications.
- `src/types.ts` defines the main data shapes shared across the pipeline.

## Build and Packaging

- `npm run dist` checks TypeScript, then delegates bundling and packaging to `@bwat47/joplin-plugin-scripts`. The shared package uses esbuild and produces `dist/` and the installable `.jpl` with publish metadata in `publish/`. Tests and fixtures are excluded from `dist/`.
- `plugin.config.json` registers the CodeMirror 6 and CodeMirror 5 content scripts as `extraScripts`. The dialog's plain JavaScript and CSS in `src/dialog/webview/` are copied into `dist/` as-is.

## Design Priorities

- Security first: HTML is sanitized before conversion output is trusted.
- Separation of concerns: paste orchestration, HTML processing, Markdown conversion, and resource handling are kept in distinct modules.
- Fail safely: when HTML conversion cannot proceed, the plugin prefers plain-text fallback over inserting unsafe or partial output.

## Testing Strategy

Tests in `src/__tests__/` focus on the main user-visible behaviors: HTML cleanup, sanitization, Markdown conversion, image handling, and paste fallback behavior.
