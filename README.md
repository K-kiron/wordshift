<p align="center">
  <img src="docs/assets/wordshift-mark.svg" alt="" width="76" height="76">
</p>
<h1 align="center">WordShift</h1>
<p align="center"><strong>A manuscript editor for writing under a word limit</strong></p>
<p align="center">A live word ruler sits above your manuscript, and a Shelf holds sentences you may want to bring back.</p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#a-150-word-application">Worked example</a> ·
  <a href="#interaction-design">Interaction design</a>
</p>

![The WordShift editor shows a shelf card above a word ruler, four color-coded sections, and the manuscript below.](docs/assets/editor-overview.webp)

*The built-in study-room example. The ruler shows how many words each section uses. The Shelf holds ideas outside the draft.*

## Quick start

Use **Node.js 24 or later** and run these commands from the repository root.

```sh
npm ci
npm start
```

1. Open [WordShift](http://127.0.0.1:8787/) and choose **Use 170-word sample**, or paste your own draft.
2. Set the word limit and choose **Build section bar**.
3. Drag a sentence card to a different section or to the **Shelf**. Try dragging a section divider to explore a shorter version. **Esc** cancels a preview, and **Undo** reverses a committed edit.

The core editing workflow runs locally with no API key. If you have a saved draft, **Resume manuscript** takes you back to it.

## What you can do

| Feature | What the current editor supports |
| --- | --- |
| **Write and import** | Type or paste into the manuscript paper, format headings and text, or **Import .txt**. The editor’s **Document → Import manuscript** also opens heading-based Markdown and WordShift project JSON. |
| **Place and reorder** | Drag sentence cards within or between sections, move cards to the Shelf, reorder whole sections, or drop a card on **+** to create a section. Drop a Shelf card onto a section’s prose to append it. Click a Shelf card or use **Shift+F10** on a bar card for placement options. Manual placement keeps every sentence’s wording and can take the draft over its limit. |
| **Set and adjust length** | Use the word ruler and limit marker to see actual counts and overage. Drag a section divider or a sentence’s length handle to preview changes. Local resizing uses available saved wordings, and a section squeeze can move eligible cards to the Shelf. |
| **Protect content** | **Solid Core** keeps an idea in its section during a squeeze. **Keep meaning** protects a selected fact or qualification. **Keep exact words** protects a phrase. **Lock sentence** preserves an entire sentence verbatim. |
| **Review and export** | Use **Write** for direct edits and **Review changes** to compare pending changes and accept or reject them. **Copy text** copies the working draft. **Document → Export manuscript** exports working or accepted text as Markdown, or a project JSON with cards, protections, and pending edits. |
| **Use model assistance** | A connected model can suggest headings and prepare shorter or longer wordings when you build the bar from pasted or imported prose. Releasing a sentence or section length control can request a rewrite. The editor shows the requested length, progress, and the result or a reason it could not be applied. |

### Connect a model

In the section editor, click the model name or **Connect a model**. Enter a compatible Chat Completions API root, the provider’s model ID, and its API key. For OpenAI, use `https://api.openai.com/v1` as the base URL. Choose **Test connection**, then **Save connection**.

On the writing page, **Open without previews** lets you start editing while wording preparation is in progress. During a rewrite, WordShift checks exact phrases and sentence locks literally. It uses a model to check protected meaning.

Model-assisted actions send relevant manuscript text to the configured provider. The local server keeps the key in memory until it stops. Drafts autosave in your browser, and a project JSON lets you keep a portable copy.

## A 150-word application

A fictional GPU request starts at **202 words** and still needs to explain why comparing two methods takes six runs. The writer protects the shared data split with **Solid Core**, marks **NVIDIA A100 80GB** with **Keep exact words**, and uses **Keep meaning** on the pilot study’s evidence limits.

![A 202-word draft becomes 167 after shelving 35 words of background, 176 after inserting a 9-word sentence, and 149 after separately shelving a 27-word detail. The limit is 150 words.](docs/assets/placement-workflow.svg)

1. Move the **35-word background story** to the Shelf. The draft now has **167 words**.
2. Add **“We will repeat each method with three random seeds.”** to the Shelf and drag it into Methods. The preview shows the exact insertion point and **176 words**, including all existing sentences.
3. Release to place the sentence. Then move the **27-word dashboard detail** to the Shelf as a separate edit. At **149 words**, the draft can explain the six runs within the form’s limit.

## Interaction design

![While an Interface order card is held over Methods, the card slot and inserted prose are highlighted. The toolbar shows a preview of 184 words against the 180-word limit.](docs/assets/placement-preview.webp)

*While the card is held over Methods, the visible insertion slot and highlighted prose show what releasing it would do. The projected count is 184 / 180 words.*

| HCI principle | How it appears in WordShift |
| --- | --- |
| **Direct manipulation** | Section widths represent word counts. Writers act on those same sections and their sentence cards, see incremental changes as they drag, and can cancel or undo. [Shneiderman, 1983](https://www.cs.umd.edu/~ben/papers/Shneiderman1983Direct.pdf) |
| **Gulfs of execution and evaluation** | Dragging a divider left expresses “use fewer words.” Protection controls express distinct intentions about placement, wording, and meaning. The manuscript, Shelf, and actual count let writers check the result in the same view. [Hutchins, Hollan & Norman, 1985](https://hci.ucsd.edu/hollan/direct-manip.pdf) |
| **Feedforward and feedback** | During the drag, the insertion slot and projected text show the consequence of a future release. After release, the saved sentence order, Shelf, and actual count show what changed. Resize feedback also distinguishes a requested target from the measured result. [Vermeulen et al., 2013](https://documentserver.uhasselt.be/bitstream/1942/14759/1/VermeulenLuytenVandenHovenConinx_chi2013.pdf) |
| **Mixed initiative** | The writer chooses what to move, what to protect, and which length to try. An optional model proposes wording after a length adjustment. Progress, comparisons, and Undo give the writer ways to inspect and correct the result. [Horvitz, 1999](https://www.microsoft.com/en-us/research/publication/principles-mixed-initiative-user-interfaces/) · [Amershi et al., 2019](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/) |

These principles motivate the interaction design. Whether the design reduces effort or improves revisions is a question for user studies.

## Develop and test

```sh
npm ci
npm run check:fluid
npm run build:fluid
npm test
npm run test:demo
npx playwright install chromium
npm run test:ui
```

`npm start` builds the manuscript editor and starts the loopback server. Tests use local fixtures and mock providers. The editor lives in [`web/fluid/`](web/fluid/), and [`server.cjs`](server.cjs) serves the app and bridges model requests.

- [Earlier workspace](docs/legacy-workspace.md) at `/workspace` shares the saved manuscript and includes Content Exchange and the Review Desk.
- [Frozen prototype](demo/README.md) at `/demo/` also opens as a [standalone HTML file](demo/dist/WordShift.html).

## License

[MIT](LICENSE). Copyright 2026 Wenhao XU.
