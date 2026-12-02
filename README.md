# WordShift

WordShift is a local writing workspace for expanding and shortening text toward desired word counts. Import a draft, set section targets and proportions, add missing sections, and review each proposed addition or deletion before it becomes part of your draft.

The original prepared-content prototype is preserved in [`demo/`](demo/README.md). The main workspace starts empty and works with your own sections and text.

## Linked content exchanges

This edition adds **Make room for an improvement**. Select an exact passage to expand and a separate passage you are willing to shorten. Write the two replacements yourself or request scoped model suggestions, review their paired preview, and apply them together. The exchange workflow treats the total target as a strict word ceiling.

An applied exchange remains visible as two linked endpoints. Use **Change compensation**, or drag its handle onto an article section, to choose a different passage to shorten. WordShift restores the old compensation and applies the new one atomically, while keeping the approved improvement byte-for-byte unchanged. The original whole-document rewrite endpoint is not called by this operation.

Active linked passages are also protected against incompatible ordinary rewrites and manual edits. Compatible edits outside them can remain; ambiguous or overlapping changes are rejected. **Release protection** keeps the current text and makes the passages ordinarily editable again. **Undo this exchange** restores its two original passages if compatible and within the ceiling. The existing workspace Undo, autosave and project export include active exchanges.

Resolve ordinary pending suggestions before entering this workflow. Exact wording protection is an application invariant, not a claim that an AI has verified semantic equivalence. Read the proposed text before applying it.

See [the French walkthrough](EXCHANGES_FR.md) and the importable fictional example in [`examples/`](examples/). A model connection is optional for the manual candidate workflow.

Implementation: `web/exchanges.js` owns anchored local changes and atomic exchange operations; `web/exchange-ui.js` provides the interface; `POST /api/rewrite-passage` returns a single passage candidate, with bounded retries and measured length checks. The application owns restoration and application of exact text; the provider cannot supply writable document sections through that endpoint.

## Run locally

Install Node.js 24 or newer, then run from this repository:

```sh
npm start
```

Open [http://127.0.0.1:8787/](http://127.0.0.1:8787/). There are no package dependencies or installation steps. Keep the server running while using the workspace.

Open **Connect a model** and configure your provider:

| Field | What to enter |
| --- | --- |
| Base URL | The compatible API root, such as `https://api.openai.com/v1`, including any provider-specific prefix. Do not append `/chat/completions`. |
| Model ID | The exact model identifier supplied by your provider. |
| API key | Your provider key. A loopback provider using HTTP may allow a blank key. |

Use **Test connection**, then **Save connection**. Testing checks the entered settings without replacing the active connection; only Save applies them. A running compatible provider, with credentials where required, is needed to generate prose; provider calls may incur charges. The default local address serves one user on the same computer. This prototype is not ready for shared hosting or production deployment.

The local server forwards requests using the provider's [chat completions interface](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create). Compatible providers can differ in supported models and response formats. The connection check uses the provider's models endpoint where supported; a successful check does not guarantee that every model can complete a rewrite.

## Edit and review

1. Import a `.txt`, `.md`, or exported project JSON file, or start with a writing brief. Imported section targets start at their existing word counts. Set the total target and adjust each section's target using its controls or the boundaries between sections. **Redistribute** keeps the total constant; **Free growth** changes the total as a section grows or shrinks.
2. Lock sections whose allocation and wording must remain fixed. The model receives them as context but is instructed to return revisions only for unlocked sections.
3. Choose **Add a section**, enter any title (for example, Conclusion) and a target, then generate its text from the whole document and writing brief. Existing and new sections use the same target controls. A blank document needs a writing brief or source text before generation.
4. Choose **Generate to targets**, or enable automatic requests after target changes. Targets update as you drag; text suggestions update after you release the control and the model responds. Automatic requests wait until a drag finishes or changes settle. Superseded requests are cancelled and stale results are discarded. Each completed rewrite shows all pending changes and selects the first refreshed change so a previous section filter cannot hide the new result. If the model returns the same wording, the status says so.
5. Read every section together in **Full article preview**, beside **The review desk**. Additions are highlighted and removals struck through; the summary reports pending additions/deletions and working/accepted word counts. Working counts include proposed additions and omit proposed deletions. Accepting or rejecting a fragment updates the complete article immediately, without a model request or resetting its reading position. The article always includes all sections, even when the review desk is filtered. Click a marked passage to select its review card, or turn off **Show changes** to read the working text without markup. The two panes scroll independently; narrow phone screens show them above and below each other. Use **Edit section text and settings** beneath the panes for manual text and titles. Returned text never replaces the draft automatically, and a provider error leaves it intact. You can explicitly accept a preview above or below target.
6. Accepting, rejecting, manually editing, or restoring wording never locks an entire section. Change the total or section targets to request another revision; suggestions stay separate from the accepted text until reviewed. Only **Lock** beside a section target prevents changes to that section's allocation and generated wording. Unlock it to revise it again. Older projects' automatic wording protection is cleared when opened, while explicit locks, text, targets, pending suggestions, and Shelf entries are preserved. Export text for a readable copy or project JSON to preserve the editable workspace.
7. Open **Shelf** to revisit accepted deletions and rejected additions. **Restore to preview** appends the exact omitted wording to the chosen unlocked section as a new suggestion. Review its effect on the section targets before accepting it. Removing a shelf item or restoring it can be undone during the session. The shelf autosaves and travels with project exports, including projects whose original sections have been removed.

Targets are desired text lengths, not upper limits. The local service measures each generated section with the same Unicode word counter as the interface and aims for ±5% (at least 2 words). A positive target requires nonempty text; a zero target proposes removing that section's text without calling the model. Total counts and each section's actual/target proportions are shown separately, so a matching total cannot hide incorrect section lengths. These are editorial word counts, not provider tokens.

Long sections are generated in pieces of at most 500 target words, with at most two measured corrections per piece. Later pieces adjust for the actual words already generated. Short pieces can receive nonrepeating continuations; oversized pieces are shortened. Expansion may add relevant explanation and clearly conditional implications, but the model is instructed to preserve source facts and avoid inventing findings, citations, or study actions. Review factual accuracy yourself. If bounded corrections still miss a target, the best valid preview is marked as not reached; the application does not label it successful or pad it to length. A revision is limited to 156 upstream calls and five minutes, and cancellation, malformed output, or a provider error discards the incomplete revision.

The workspace supports 1–12 sections, total targets of 0–20,000 words, and up to 300,000 text characters on each side of a comparison. The shelf holds up to 200 items and 300,000 characters; remove an item or export a backup before making more decisions if it fills up. Markdown import recognizes `#` through `######` headings; it does not render full Markdown or import PDF/Word files. Large replacement spans use coarser review fragments to keep comparisons responsive. The maximum target is an allocation bound, not a promise that every provider can finish a revision before its deadline.

OpenAI models such as `gpt-6-luna` and `gpt-4o-mini` can be configured for low-cost checks. Model quality still affects instruction following and factual accuracy. Requests to `https://api.openai.com/v1` have a finite completion-token limit based on the current piece's target, capped at 16,384 tokens. These two models also use JSON mode; Luna uses `reasoning_effort: none` for this prose workflow. A truncated response produces an error and leaves both accepted text and pending suggestions intact. Other compatible providers retain their own generation defaults. Larger targets and corrections can send multiple model requests. Call and token limits do not enforce a dollar budget: monitor your provider's usage and remaining credits, and keep automatic rewriting off until you want repeated requests.

## Your text and credentials

Draft text and pending review decisions autosave in this browser's local storage. That storage can contain private prose and remains on the device until replaced or cleared. Browser cleanup, private browsing, or a changed local address can make saved work unavailable. Export project backups for anything you need to keep. **New document** replaces the saved workspace after confirmation; its session Undo history remains in memory until refresh. An unreadable saved workspace is preserved for recovery until you explicitly import or start a new document.

The API key is held only in the local server process's memory. It is not saved in browser storage, project files, exports, or application logs. Restarting the server clears it, so enter it again for the next session. Rewrite requests send the document, including locked sections as context, its targets, and your instructions to the configured provider. Choose an endpoint you trust with that content.

## Verify and develop

```sh
npm test
npm run test:demo
npm run build:demo
```

Workspace tests use a fake local upstream provider and require no real credentials or paid calls. The demo checks preserve the prepared-content behavior. The demo build recreates the self-contained [`demo/dist/WordShift.html`](demo/dist/WordShift.html); it can still be opened directly without a server. With the local server running, the frozen demo is also available at [http://127.0.0.1:8787/demo/](http://127.0.0.1:8787/demo/).

Pull requests and pushes to `main` run both sets of checks and verify that the demo bundle matches its sources. The main workspace serves static files directly and needs no build step.

| Path | Purpose |
| --- | --- |
| `server.cjs` | Local static server and provider bridge |
| `web/` | Workspace interface, allocation state, and fragment review |
| `test/` | Workspace and provider behavior checks |
| `demo/` | Frozen prepared-content prototype, checks, and standalone build |

## License

[MIT](LICENSE). Copyright 2026 Wenhao XU.
