# WordShift frozen demo

A browser prototype for editing within a shared word budget. Resize sections, compare proposed changes, and accept or reject individual additions and deletions while keeping the content you have already chosen.

This preserved interaction demo uses prepared English sentences and fictional campus study data. It demonstrates editing interactions; it does not generate new prose.

## Open the frozen demo

Open [`dist/WordShift.html`](dist/WordShift.html) in a modern browser. This self-contained file needs no installation, server, account, or network connection.

To serve the source version locally instead, run:

```sh
npm start
```

Run this from the repository root, then open <http://127.0.0.1:8787/demo/>. The model-connected workspace is at the server root; this demo remains separate.

## Try an editing decision

1. Increase the Methods allocation. In **Redistribute** mode, other unlocked sections give up space; **Free growth** lets the total follow individual sections. Drag a slider or allocation boundary, or type a requested length.
2. Inspect the tracked changes in the document and the **Before & after** panel. Accept one Methods addition, then reject one Background deletion. Each action affects only that contiguous changed fragment and updates the counts immediately.
3. Compare **Working preview**, which includes unresolved proposals, with **Accepted**, which reflects decisions already committed to the baseline. Restoring deleted words can put the preview over its limit. Make room elsewhere or raise the limit.
4. Review the remaining fragments individually, or use **Accept all remaining** when the preview fits the budget. **Reject all remaining** discards unresolved changes while preserving individual acceptances. Turn off **Show changes** to read a clean preview.

Before & after compares against the accepted baseline. A fragment decision keeps its affected content block fixed during later automatic resizing, so a later drag cannot silently replace that decision. Use **Edit** to revise the block directly, or **Reset demo** to start over. **Undo** restores the previous decision or proposal.

Use **Review section** to focus on one section or see all pending fragments. Section counts include protected changes; **Previous** and **Next** skip protected blocks. Comparison tabs and marked phrases select the matching section. After a decision, the reviewer moves to a nearby available fragment instead of returning to the top of the list. **Undo** also restores the previous section and selected fragment. Bulk actions still apply to all remaining changes across every section.

You can also add an idea, choose reductions at the exchange desk, restore shelved content, protect a block, and export the working text. Removed text shown for review is excluded from the working word count and export.

## Behavior and limits

- Prepared rewrites use complete sentences within each block's available range. Actual counts can differ from requested allocations; the interface reports those limits. Text is never padded or cut mid-sentence.
- Allocation locks preserve a section's allocation and text. Content protection and direct edits preserve exact wording. Shelved ideas return only when restored.
- Word counts include whitespace-separated tokens containing an English letter or digit. Headings are excluded.
- Word comparisons retain original text. Very large replacement spans use a coarser comparison to keep resizing responsive.
- The session stays in browser memory. There are no service calls, uploads, or persistent storage. Refreshing or closing the page loses the session; export text to keep a copy.

## Develop and verify

Run the following commands from the repository root with Node.js 24 or newer. There are no package dependencies or installation steps.

```sh
node demo/model.test.cjs
node demo/diff.test.cjs
node demo/review.test.cjs
node demo/app.test.cjs
node demo/build.cjs
```

The build combines the source files into the tracked, self-contained `demo/dist/WordShift.html`. Rebuild it after changing the source.

Pull requests and pushes to `main` run the four behavior checks and rebuild the standalone file alongside the workspace tests using Node.js 24. The build check fails if the committed bundle differs from its sources.

| File | Purpose |
| --- | --- |
| `dist/index.html` | Source page and controls |
| `dist/style.css` | Layout, styling, and responsive presentation |
| `dist/presets.js` | Fictional study content and prepared sentence variants |
| `dist/model.js` | Word counting, allocations, and content state |
| `dist/diff.js` | Word comparisons and changed fragments |
| `dist/review.js` | Individual review decisions and accepted baseline |
| `dist/app.js` | Browser interactions and rendering |
| `build.cjs` | Standalone file assembly |
| `*.test.cjs` | Dependency-free behavior checks |

## License

[MIT](../LICENSE). Copyright 2026 Wenhao XU.

