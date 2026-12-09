import { useMemo } from 'react';
import { allowedWordings, countWords, factOptions, nearestWording, phraseRetained, preservation } from './model';
import type { ContentBlock, Wording } from './model';
import { HighlightedWording } from './editors';

type Props = {
  block: ContentBlock;
  themeKey: string;
  index: number;
  text: string;
  target: number;
  previewing: boolean;
  onUse: (wording: string) => void;
};

export function SentenceWordings({ block, themeKey, index, text, target, previewing, onUse }: Props) {
  const { choices, allowed, all, stops } = useMemo(() => {
    const choices = allowedWordings(block, themeKey, index);
    const allowed = new Set(choices.map(option => option.text));
    const options = new Map<string, Wording>();
    for (const option of [...allowedWordings({ ...block, protection: undefined }, themeKey, index), ...choices]) {
      options.set(option.text, option);
    }
    const all = [...options.values()].sort((a, b) => a.words - b.words);
    const stops = [...new Set(all.map(option => option.words))];
    return { choices, allowed, all, stops };
  }, [block, themeKey, index]);

  const rules = preservation(block);
  const facts = factOptions(block);
  const shortest = choices[0];
  const nearest = nearestWording(choices,text,target);
  const permittedLengths = new Set(choices.map(option => option.words));
  const first = stops[0], last = stops.at(-1);
  function excludedReason(option: Wording) {
    if (rules.exact) return 'Whole sentence locked';
    const missing = rules.facts.filter(id => !option.facts.includes(id))
      .map(id => facts.find(fact => fact.id === id)?.label || id);
    const changed = rules.phrases.filter(phrase => !phraseRetained(option.text, phrase, rules));
    return [
      ...missing.map(fact => 'Missing meaning · ' + fact),
      ...changed.map(phrase => 'Missing protected wording · “' + phrase + '”')
    ].join(' / ') || 'Excluded by protection';
  }

  if (!all.length) return null;
  return <div className="saved-wordings">
    {previewing && nearest && <div className="previewbox" data-sentence-preview={block.id}>
      <strong>Closest saved wording · {nearest.words}w</strong>
      <p><HighlightedWording text={nearest.text} phrases={rules.phrases} /></p>
    </div>}
    {all.length > 1 && <>
      <div className="length-actions">
        <button type="button" disabled={!shortest || shortest.words >= countWords(text)}
          onClick={() => { if (shortest) onUse(shortest.text); }}>Shortest allowed</button>
        <small>{choices.length} of {all.length} saved wordings available</small>
      </div>
      {last > first && <div role="img" aria-label={'Saved word lengths. ' + stops.map(n =>
        n + ' words ' + (permittedLengths.has(n) ? 'available' : 'excluded by protection')).join(', ')}>
        <div className="length-stops" aria-hidden="true">{stops.map(n =>
          <i key={n} data-length-stop={n} data-permitted={permittedLengths.has(n)}
            style={{ left: ((n - first) / (last - first)) * 100 + '%' }}
            title={n + ' words · ' + (permittedLengths.has(n) ? 'Available' : 'Excluded by protection')} />)}</div>
        <div className="length-endpoints" aria-hidden="true"><span>{first}w</span>
          <span>● Available　○ Excluded</span><span>{last}w</span></div>
      </div>}
      <details className="wording-list"><summary>Compare saved wordings</summary>
        <ul>{all.map(option => <li key={option.text} data-allowed={allowed.has(option.text)}>
          <strong>{option.words}w</strong>
          <div><small>{option.text === text ? 'Current' : allowed.has(option.text) ? 'Available' : excludedReason(option)}</small>
            <p><HighlightedWording text={option.text} phrases={rules.phrases} /></p>
            {allowed.has(option.text) && option.text !== text &&
              <button type="button" onClick={() => onUse(option.text)}>Use wording</button>}
          </div>
        </li>)}</ul>
      </details>
    </>}
  </div>;
}
