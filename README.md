# WordShift

WordShift is a local manuscript editor for deciding which ideas earn space under a word limit. The homepage opens directly on editable manuscript paper. Type or paste a response, import a UTF-8 text file, or try the 170-word sample. If you have a saved manuscript, **Resume manuscript** reopens it in the section editor.

## Run locally

Use Node.js 24 or later. Install the locked dependencies and start the workspace:

```sh
npm ci
npm start
```

Open [WordShift](http://127.0.0.1:8787/). Startup builds the editor locally. The server listens on the loopback address for one writer on this computer.

Click the model name or **Connect a model** to open settings over the manuscript. Enter the compatible API root (for example `https://api.openai.com/v1`), the provider’s model ID (for example `gpt-6-luna`), and the API key. A local HTTP provider may accept a blank key. **Test connection** checks the entered settings. **Save connection** applies them to the running server. The dialog closes after saving. Credentials stay in server memory. Rewrites use the provider’s chat completions endpoint and may incur charges.

## Edit in the manuscript

- **Build the section bar.** Paste the response from your form onto the writing page, or use **Import .txt**. Set **Limit** to the form’s word limit, then select **Build section bar**. With model assistance enabled, WordShift suggests titles for untitled paragraphs and prepares shorter and longer versions of eligible sentences. Your original wording stays on the page. Drag a divider and hold it to see cuts and additions from a saved alternative. Press Escape to return to the original. Choose **Open without previews** to start editing before wording preparation finishes.
- **Edit and copy.** In the section editor, **Write** lets you edit sentences directly and **Adjust length** returns to the bar. **Copy text** copies the working prose for pasting back into a form.

- **Protect a passage.** Select text in the manuscript and click **Keep meaning** to protect the selection in one action. **Specify a different meaning…** lets you pick a fact or describe one explicitly. **Keep exact words** preserves the selected wording. **Lock sentence** keeps the entire sentence verbatim. Selection can span sentences. The labels next to a sentence show its active rules and let you release them individually.
- **Resize a sentence.** Drag its ↔ handle horizontally or use the length control. While dragging, the manuscript previews the nearest permitted saved wording. Open **Compare saved wordings** to see eligible versions or use the shortest saved wording. Pull the same handle upward to anchor the idea in its section. With a connected model, releasing the handle requests a rewrite for that sentence. The other sentences keep their wording. Independent model review checks protected meaning. Local checks enforce exact words and sentence locks. Rewrites within the target range are applied automatically. When a verified alternative falls outside it, you can compare it with the current wording and choose whether to use it. If no usable rewrite is available, the status shows your target, the closest measurable candidate, and the reason.
- **Resize a section.** Drag its right divider. The dashed boundary marks the starting length and the solid boundary marks the target. The affected sentences show suggested cuts and additions at their word positions. When only the length is known, a sentence shows its estimated word change. Density estimates compression from word counts. As you cross a shelf threshold, eligible ideas move out in the preview. Protected ideas stay. Drag back or press Escape to reconsider. Release to save the previewed shelf moves immediately. The model receives suggested sentence budgets for the section. It can use a saved preview after checking the wording. A failed or cancelled rewrite keeps the saved placement. You can resize another section while it works. A new adjustment to the same section supersedes its earlier request. While the model works, each affected sentence shows a pending marker, and the toolbar counts active requests. When a rewrite is applied, the changed sentences briefly light up and the bar shows the actual and target boundaries. Open **Compare this rewrite** to see the actual cuts and additions in the manuscript. Undo follows the order of your gestures. With no model connected the editor uses available local wordings and shelf movements.
- **Move and budget.** Drag a section heading across its neighbors. They slide aside and leave a gap the width of the lifted section. Drag back to restore the previous order or release to move the section and its sentences together. You can also use the heading’s Earlier/Later controls or arrow keys. Drag a sentence card between two cards to preview its position in the manuscript. Release to confirm, drag back or press Escape to cancel. Cards can also move onto the shelf or into a gap between sections to create a section. Moving a card preserves its anchor and wording settings. The shelf records its source section and how it was moved. Open a narrow section’s details to inspect its cards. Click the limit flag to enter a number or hold it to drag it along the ruler. The axis adapts to the limit.
- **Place ideas.** Drag an idea from the shelf into a section to add its saved wording alongside the existing sentences. Placement works locally, even above the word limit. The word count shows the overage so you can adjust the text afterward. Click a bar card to focus and highlight its sentence in the manuscript. The checkbox at the start of a card toggles Solid Core and keeps the idea in its section during a squeeze. To choose a placement, click a shelf card or use right-click or Shift+F10 on a bar card.
- **Review changes.** When there are pending edits, **Review changes** appears beside the manuscript title. Inspect, accept, or reject the changes there. Each decision can be undone.
- **Import or export.** Open **Document** to import text, Markdown, or project JSON, or to download the working text, accepted text, or full project.
- **Try the grant example.** The examples in the **Document** menu switch between the 170-word study-room abstract and the 228-word MRI grant with a 180-word limit. The grant's first sentence has several saved lengths to try with **Keep meaning**, **Keep exact words**, and **Lock sentence**.

The earlier preset prototype is available under [demo](demo/README.md).

## Earlier workspace

Existing bookmarks to `/workspace` still open the earlier workspace and share the saved document with the manuscript editor. The controls below describe that view.

### Allocate content under a shared budget

1. **Capture a passage.** Select unique wording within one section of the full article and choose **Make content card**. **Add a note** saves new material on the inventory shelf. **Copy to inventory** also lets you reuse a fragment from the Review Desk shelf. A click on a packed passage selects its card. **Show in article** locates the corresponding wording.
2. **Choose its detail.** In **Edit detail levels**, enter Minimal, Concise, Detailed, or Full versions and describe which information each contains. You can ask a connected model to suggest alternatives from the Full text. Review the suggestions before saving them. For a qualification or figure, enter an exact phrase that each usable version must contain. Use **Must keep** for a packed unit that must stay in the article. Its wording can still be shortened while preserving the phrase. Use **Lock card** to freeze its current wording, level, and placement.
3. **Pack and exchange.** Open **Content Exchange** at the top of the Content workspace. Pick an inventory card and its destination, or add the information you want to include. Under **Choose what makes room**, compare up to three plans built from your cards and their saved detail levels. A plan can shorten passages, move a card to inventory, or spread reductions across sections. Select a plan to preview the changes and projected total, or customize the reductions yourself. You can also drag cards between sections or use their destination and position menus. In **Redistribute**, an exchange can use spare capacity or reduce an existing overage. An exchange that grows the overage needs further reductions. **Free growth** permits an over-target preview. Section generation targets stay under the author's control.
4. **Review and reuse.** Choose **Send to Review Desk** to stage the entire exchange. Accept or reject the wording there, edit the text manually, or undo the exchange. Project export and browser autosave preserve cards, wording levels, placements, and protection settings. If manual edits or review change an anchor, reconnect its card to identifiable wording or remove the card to release its constraints. Removing a card leaves the prose in place.

Packing and author-written levels work locally. Requesting suggested levels sends the selected Full wording and its protected phrase to the configured provider. **Generate to targets** uses each packed card's settings when drafting its section.

| Card setting | What happens during a rewrite |
| --- | --- |
| **Flexible** | The model can rephrase, shorten, or omit the card to meet the target. An omitted card keeps its saved wording and can be packed again. |
| **Optional** | The model can rephrase the card or cut it first when space is tight. |
| **Must keep** | The draft must retain the information in the selected detail level, including quantities, comparisons, and qualifications. The model can change the wording. |
| **Protected phrase** | The specified phrase must appear verbatim in the passage for that card, including on Flexible and Optional cards. |
| **Lock card** | The card keeps its current wording verbatim in its section. Multiple locked passages keep their order. |

The workspace sends the selected source wording, its current passage, and relevant exclusions to the configured provider. It checks locks and protected phrases literally. When a Must keep passage is rewritten, a separate model check compares the candidate with the selected source. The review desk shows the proposed prose, and **Show in article** locates the passage associated with a card. Check the meaning before accepting. Card checks and repairs can use additional provider calls.

For a document with cards that need meaning or passage checks, a section targeting up to 120 words can receive two extra attempts to meet its length and content requirements. The model can reserve space for exact wording and let the workspace insert the original passage. If repeated paraphrases lose Must keep information, a final attempt uses the selected source wording and asks the model to write around it. The workspace counts the assembled prose and checks the cards again before staging it for review.

## Edit and review

1. Import a `.txt`, `.md`, or exported project JSON file, or start with a writing brief. Imported section targets start at their existing word counts. Set the total target and adjust each section's target using its controls or the boundaries between sections. **Redistribute** keeps the total constant; **Free growth** changes the total as a section grows or shrinks.
2. Lock sections whose allocation and wording must remain fixed. The model receives them as context but is instructed to return revisions only for unlocked sections.
3. Choose **Add a section**, enter any title (for example, Conclusion) and a target, then generate its text from the whole document and writing brief. Existing and new sections use the same target controls. A blank document needs a writing brief or source text before generation.
4. Choose **Generate to targets**, or enable automatic requests after target changes. Targets update as you drag; text suggestions update after you release the control and the model responds. Automatic requests wait until a drag finishes or changes settle. Superseded requests are cancelled and stale results are discarded. Each completed rewrite shows all pending changes and selects the first refreshed change so a previous section filter cannot hide the new result. If the model returns the same wording, the status says so.
5. Read all sections in **Live manuscript**. Turn on **Show changes** to see additions and deletions, or open **Review desk** to compare and decide on individual fragments. The working word count includes proposed additions and excludes proposed deletions. Each decision updates the text immediately. Use **Edit section text and settings** to edit section titles and accepted wording.
6. Accepting, rejecting, manually editing, or restoring wording never locks an entire section. Change the total or section targets to request another revision; suggestions stay separate from the accepted text until reviewed. Only **Lock** beside a section target prevents changes to that section's allocation and generated wording. Unlock it to revise it again. Older projects' automatic wording protection is cleared when opened, while explicit locks, text, targets, pending suggestions, and Shelf entries are preserved. Export text for a readable copy or project JSON to preserve the editable workspace.
7. Open **Shelf** to revisit accepted deletions and rejected additions. **Restore to preview** appends the exact omitted wording to the chosen unlocked section as a new suggestion. Review its effect on the section targets before accepting it. Removing a shelf item or restoring it can be undone during the session. The shelf autosaves and travels with project exports, including projects whose original sections have been removed.

Targets are desired text lengths, not upper limits. The local service measures each generated section with the same Unicode word counter as the interface and aims for ±5% (at least 2 words). A positive target requires nonempty text; a zero target proposes removing that section's text without calling the model. Total counts and each section's actual/target proportions are shown separately, so a matching total cannot hide incorrect section lengths. These are editorial word counts, not provider tokens.

Long sections are generated in pieces of at most 500 target words, with at most two measured corrections per piece. Later pieces adjust for the actual words already generated. Short pieces can receive nonrepeating continuations; oversized pieces are shortened. Expansion may add relevant explanation and clearly conditional implications, but the model is instructed to preserve source facts and avoid inventing findings, citations, or study actions. Review factual accuracy yourself. If bounded corrections still miss a target, the best valid preview is marked as not reached; the application does not label it successful or pad it to length. A revision is limited to 156 upstream calls and five minutes, and cancellation, malformed output, or a provider error discards the incomplete revision.

The workspace supports 1–12 sections, total targets of 0–20,000 words, and up to 300,000 text characters on each side of a comparison. The shelf holds up to 200 items and 300,000 characters; remove an item or export a backup before making more decisions if it fills up. Markdown import recognizes `#` through `######` headings; it does not render full Markdown or import PDF/Word files. Large replacement spans use coarser review fragments to keep comparisons responsive. The maximum target is an allocation bound, not a promise that every provider can finish a revision before its deadline.

OpenAI models such as `gpt-6-luna` and `gpt-4o-mini` can be configured for low-cost checks. Model quality still affects instruction following and factual accuracy. Requests to `https://api.openai.com/v1` have a finite completion-token limit based on the current piece's target, capped at 16,384 tokens. These two models also use JSON mode; Luna uses `reasoning_effort: none` for this prose workflow. A truncated response produces an error and leaves both accepted text and pending suggestions intact. Other compatible providers retain their own generation defaults. Larger targets and corrections can send multiple model requests. Call and token limits do not enforce a dollar budget: monitor your provider's usage and remaining credits, and keep automatic rewriting off until you want repeated requests.

## Your text and credentials

Draft text and pending review decisions autosave in this browser's local storage. That storage can contain private prose and remains on the device until replaced or cleared. Browser cleanup, private browsing, or a changed local address can make saved work unavailable. Export project backups for anything you need to keep. **New document** replaces the saved workspace after confirmation; its session Undo history remains in memory until refresh. An unreadable saved workspace is preserved for recovery until you explicitly import or start a new document.

The API key is held only in the local server process's memory. It is not saved in browser storage, project files, exports, or application logs. Restarting the server clears it, so enter it again for the next session. Rewrite requests send the document, including locked sections as context, its targets, its content constraints, and your instructions to the configured provider. Choose an endpoint you trust with that content.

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
