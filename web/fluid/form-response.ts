export type FormSection = { id: string; title: string; text: string; words: number; needsTitle: boolean };
export type FormPlan = { sections: FormSection[]; words: number };
export type TitleSession = { csrfToken: string; connection: { configured: boolean; model: string } };
export const storageKey = 'wordshift.workspace.v1';

const commonTitle = /^(background|introduction|motivation|problem|clinical problem|objectives?|purpose|method(?:s|ology)?|approach|validation|evaluation|results?|findings?|discussion|conclusions?|significance|impact|broader impacts?|(?:specific )?aims?|背景|目的|方法|结果|结论)\s*(?:[:：]\s*(.*))?$/i;

export function analyzeResponse(raw: string): FormPlan {
  if (raw.length > 300000) throw Error('Use up to 300,000 characters.');
  const sections: FormSection[] = [];
  let heading = '', lines: string[] = [], inlineHeading = false;
  function flush() {
    const body = lines.join('\n').trim();
    const parts = heading ? [body] : body.split(/\n[\t ]*\n+/);
    for (const part of parts) {
      if (!part.trim() && !heading) continue;
      const i = sections.length + 1;
      sections.push({ id: 'section-' + i, title: heading || 'Paragraph ' + i, text: part.trim(),
        words: (window as any).WordShiftDocument.count(part), needsTitle: !heading });
    }
    lines = [];
  }
  for (const line of raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const clean = line.trim();
    const md = clean.match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/);
    const plain = clean.match(commonTitle);
    const standalone = clean.match(/^([^:：]{1,120})[:：]$/);
    if (md || plain || standalone) {
      flush();
      heading = (md?.[1] || plain?.[1] || standalone![1]).trim();
      if (heading.length > 120) throw Error('Use section headings of up to 120 characters.');
      inlineHeading = !!plain?.[2];
      if (inlineHeading) lines.push(plain![2]);
    } else if (inlineHeading && !clean) {
      flush(); heading = ''; inlineHeading = false;
    } else {
      lines.push(line);
    }
  }
  flush();
  if (sections.length > 12) throw Error('The editor supports 12 sections. Group related paragraphs under a heading.');
  return { sections, words: sections.reduce((total, s) => total + s.words, 0) };
}

export async function titleSession(signal: AbortSignal): Promise<TitleSession> {
  const response = await fetch('/api/session', {signal});
  if (!response.ok) throw Error('The local model service could not be reached.');
  return response.json();
}

export async function nameSections(plan: FormPlan, session: TitleSession, signal: AbortSignal): Promise<FormPlan> {
  const missing = plan.sections.filter(section => section.needsTitle);
  if (!missing.length || !session.connection.configured) return plan;
  const result = await fetch('/api/section-titles', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-WordShift-Token': session.csrfToken},
    body: JSON.stringify({sections: missing.map(({id, text}) => ({id, text}))}), signal
  });
  const data = await result.json();
  if (!result.ok) throw Error(data?.error?.message || 'Section naming failed.');
  if (!Array.isArray(data.titles) || data.titles.length !== missing.length) throw Error('Incomplete section titles.');
  const names = new Map<string, string>();
  for (const row of data.titles) {
    if (!row || names.has(row.id) || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 120 || /[\u0000-\u001f\u007f]/.test(row.title))
      throw Error('Invalid section title.');
    names.set(row.id, row.title.trim());
  }
  if (!missing.every(row => names.has(row.id))) throw Error('Section titles did not match the paragraphs.');
  return {...plan, sections: plan.sections.map(s => s.needsTitle ? {...s, title:names.get(s.id)!, needsTitle:false} : s)};
}

export function formProject(plan: FormPlan, limit: number, title = 'Application response') {
  if (!plan.sections.length) throw Error('Paste your writing or select a file.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 20000) throw Error('Enter a word limit from 1 to 20,000.');
  const D = (window as any).WordShiftDocument;
  const state = D.create();
  state.title = title;
  state.budget = limit;
  let cumulative = 0, assigned = 0;
  state.sections = plan.sections.map(({id, title, text, words}, i) => {
    cumulative += words;
    const allocation = Math.round(limit * (plan.words ? cumulative / plan.words : (i + 1) / plan.sections.length));
    const target = allocation - assigned;
    assigned = allocation;
    return {id, title, text, target, locked:false, kept:false};
  });
  const project = (window as any).WordShiftPassages.prepare(state, D);
  // Ordinary sentences are already draggable. Store cards only where there are alternative wordings.
  project.units = project.units.filter(unit => unit.variants.slice(0, 3).some(Boolean));
  return project;
}
