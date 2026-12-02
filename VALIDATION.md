# Validation — content exchanges

Validated on 2026-12-02 with Node.js 24.22.3.

| Check | Result |
| --- | --- |
| `npm test` | 140 passed, 0 failed |
| `npm run test:demo` | Passed; original prepared demo preserved |
| Exchange document model | 22 behavioral tests passed |
| Scoped provider/API additions | 19 tests passed with local mock providers |
| App handlers | 44 tests passed, including 9 new exchange scenarios |

The principal invariant is tested end to end through the actual UI handlers: after creating an exchange and changing its compensation, the approved benefit remains byte-for-byte identical, the previous cut is restored, the new cut alone is applied, and unrelated text is retained.

Other covered cases include stale asynchronous results, over-budget previews, explicit removal, multiple exchanges, protected passages, repeated text ambiguity, compatible manual edits in the same section, import/export/reload, Undo, release, malformed provider output and cancellation. A reconnection test inspects the outgoing API request and verifies that it contains only the selected compensation passage and constraints, with no request to `/api/rewrite` and no approved benefit text.

The current scoped model workflow protects exact text, not the truth or semantic equivalence of model prose. Actual provider quality still needs evaluation with the user's chosen model.

UI tests exercise real rendering and event-handler code in the repository's DOM test harness. No claim of visual browser verification is made: the installed browser launcher had no executable binary, and the browser download was unavailable in the execution environment. A visual check in the user's browser remains necessary, particularly for native text selection and drag-and-drop ergonomics.

The example document is fictional. Its measured totals are 343 words initially, 342 after the first exchange and 338 after the alternative compensation. No external model calls or publication were performed during verification.
