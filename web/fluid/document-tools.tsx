import React, { useEffect, useRef, useState } from 'react';
import { EditorDialog } from './editors';
import {analyzeResponse, formProject, nameSections, titleSession} from './form-response';

type PublicConnection = { configured: boolean; baseUrl: string; model: string; hasKey: boolean };
type Props = {
  tool: 'import' | 'export' | 'connection';
  project: any;
  onImport: (project: any) => void;
  onConnection: (connection: PublicConnection, token: string) => void;
  onClose: () => void;
};

const documents = () => (window as any).WordShiftDocument;
const fileLimit = 12 * 1024 * 1024;

async function parseManuscript(text: string, fileName: string, signal: AbortSignal, localOnly: boolean) {
  const D = documents(), input = text.trim();
  if (!input) throw new Error('Paste your writing or choose a file first.');
  const jsonFile = /\.json$/i.test(fileName);
  let parsed;
  if (jsonFile || input.startsWith('{')) {
    try { parsed = JSON.parse(input); }
    catch {
      if (jsonFile || /"version"\s*:/.test(input)) throw new Error('The project file contains invalid JSON.');
    }
  }
  if (jsonFile || (parsed && typeof parsed === 'object' && ('version' in parsed || 'sections' in parsed))) {
    return D.validate(parsed);
  }
  if (/^#{1,6}[\t ]+/.test(text)) {
    const project = (window as any).WordShiftPassages.prepare(D.importText(text), D);
    project.units = project.units.filter(unit => unit.variants.slice(0,3).some(Boolean));
    return project;
  }
  let plan = analyzeResponse(text);
  if (!plan.words) return D.importText(text);
  if (!localOnly && plan.sections.some(s=>s.needsTitle)) {
    const session = await titleSession(signal);
    plan = await nameSections(plan, session, signal);
  }
  return formProject(plan, Math.min(20000, plan.words), 'Imported manuscript');
}

function ImportDialog({ onImport, onClose }: Pick<Props, 'onImport' | 'onClose'>) {
  const [text, setText] = useState(''), [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false), [error, setError] = useState('');
  const [importing, setImporting] = useState(false), [localOnly, setLocalOnly] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null), revision = useRef(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { revision.current++; request.current?.abort(); }, []);

  async function readFile(file?: File) {
    const ticket = ++revision.current;
    request.current?.abort(); setImporting(false);
    setFileName(file?.name || ''); setText(''); setError(''); setReading(false);
    if (!file) return;
    if (file.size > fileLimit) { setError('Choose a file of at most 12 MB.'); return; }
    setReading(true);
    try {
      const content = await file.text();
      if (ticket === revision.current) setText(content);
    } catch {
      if (ticket === revision.current) setError('This file could not be read.');
    } finally {
      if (ticket === revision.current) setReading(false);
    }
  }

  return <EditorDialog title="Import manuscript" onClose={onClose}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (reading || importing) return;
      const ticket = ++revision.current, controller = new AbortController();
      request.current = controller; setImporting(true); setError('');
      try {
        const project = await parseManuscript(text, fileName, controller.signal, localOnly);
        if (ticket !== revision.current) return;
        onImport(project); onClose();
      } catch (e) { if (ticket === revision.current) setError(e instanceof Error ? e.message : 'Import failed.'); }
      finally { if (ticket === revision.current) setImporting(false); }
    }}>
      <label className="edit-label" htmlFor="fluid-import-text">Paste text, Markdown, or a WordShift project</label>
      <textarea id="fluid-import-text" autoFocus rows={6} value={text} onChange={e => {
        revision.current++; request.current?.abort(); setImporting(false);
        setText(e.target.value); setReading(false); setError(''); setFileName('');
        if (fileInput.current) fileInput.current.value = '';
      }}/>
      <label className="edit-label" htmlFor="fluid-import-file">Or choose a file</label>
      <input ref={fileInput} id="fluid-import-file" type="file" accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json" onChange={e => void readFile(e.target.files?.[0])}/>
      <label className="edit-label"><input type="checkbox" checked={localOnly} disabled={importing} onChange={e=>setLocalOnly(e.target.checked)}/> Use numbered labels for untitled paragraphs</label>
      <p className="text-sm text-slate-600">Otherwise a connected model receives untitled paragraphs to name them. Existing headings and project files keep their titles. Import can be undone.</p>
      <p role="status">{error || (reading ? 'Reading file…' : importing ? 'Preparing sections…' : '')}</p>
      <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" type="submit" disabled={reading || importing || !text.trim()}>Replace manuscript</button></div>
    </form>
  </EditorDialog>;
}

function ExportDialog({ project, onClose }: Pick<Props, 'project' | 'onClose'>) {
  const [error, setError] = useState('');
  function download(kind: 'project' | 'working' | 'accepted') {
    try {
      const D = documents();
      const sections = kind === 'working' ? project.sections.filter(s => !s.fluidHidden || D.workingText(project, s.id)) : project.sections;
      const data = kind === 'project' ? D.serialize(project) : '# ' + project.title + '\n\n' + sections.map(s =>
        '## ' + s.title + '\n\n' + (kind === 'accepted' ? s.text : D.workingText(project, s.id))).join('\n\n');
      const url = URL.createObjectURL(new Blob([data], { type: kind === 'project' ? 'application/json' : 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'wordshift-' + kind + (kind === 'project' ? '.json' : '.md');
      try { a.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed.'); }
  }
  return <EditorDialog title="Export manuscript" onClose={onClose}>
    <div className="grid gap-2">{([
      ['working', 'Working text', 'Markdown with all current edits'],
      ['accepted', 'Accepted text', 'Markdown with accepted wording'],
      ['project', 'Project file', 'JSON with the shelf, protections, and pending edits']
    ] as const).map(([kind, label, hint]) => <button key={kind} type="button" className="text-left" onClick={() => download(kind)}>
      <strong className="block">{label}</strong><span className="text-sm text-slate-600">{hint}</span>
    </button>)}</div><p role="status">{error}</p>
  </EditorDialog>;
}

export function ConnectionDialog({ onConnection, onClose }: Pick<Props, 'onConnection' | 'onClose'>) {
  const [session, setSession] = useState<{ csrfToken: string; connection: PublicConnection } | null>(null);
  const [baseUrl, setBaseUrl] = useState(''), [model, setModel] = useState('');
  const [busy, setBusy] = useState<'' | 'test' | 'save' | 'disconnect'>('');
  const [message, setMessage] = useState(''), [attempt, setAttempt] = useState(0);
  const keyInput = useRef<HTMLInputElement>(null), request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setMessage('Loading connection…');
    fetch('/api/session', { signal: controller.signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!data.csrfToken || !data.connection) throw new Error();
      if (!controller.signal.aborted) {
        setSession(data); setBaseUrl(data.connection.baseUrl || 'https://api.openai.com/v1');
        setModel(data.connection.model || ''); setMessage('');
      }
    }).catch(() => { if (!controller.signal.aborted) setMessage('Could not reach the local model service.'); });
    return () => { controller.abort(); request.current?.abort(); };
  }, [attempt]);

  function edit() {
    if (busy === 'test') { request.current?.abort(); request.current = null; setBusy(''); }
    setMessage('');
  }
  async function submit(action: 'test' | 'save' | 'disconnect') {
    if (!session || request.current) return;
    const controller = new AbortController();
    request.current = controller; setBusy(action); setMessage(action === 'test' ? 'Checking the provider…' : '');
    try {
      const token = session.csrfToken, headers = { 'Content-Type': 'application/json', 'X-WordShift-Token': token };
      const key = keyInput.current?.value || '';
      const payload = { baseUrl: baseUrl.trim(), model: model.trim(), ...(key && { apiKey: key }) };
      const res = await fetch(action === 'test' ? '/api/connection/test' : '/api/connection', {
        method: action === 'test' ? 'POST' : action === 'save' ? 'PUT' : 'DELETE', headers,
        ...(action !== 'disconnect' && { body: JSON.stringify(payload) }), signal: controller.signal
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(data?.error?.message || 'The connection request failed.');
      if (action === 'test') {
        setMessage(data.warning || (data.modelFound ? 'The provider lists this model. Save connection to use it.' :
          'The endpoint responded. A rewrite will check model availability.'));
      } else {
        if (keyInput.current) keyInput.current.value = '';
        onConnection(data.connection, token); onClose();
      }
    } catch (e) {
      if (!controller.signal.aborted) setMessage(e instanceof Error ? e.message : 'The local service is unavailable.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(''); }
    }
  }
  const mutating = busy === 'save' || busy === 'disconnect';
  const fields = 'w-full border border-slate-300 rounded-lg px-3 py-2';
  return <EditorDialog title="Model connection" onClose={() => { if (!mutating) onClose(); }}>
    <form onSubmit={e => { e.preventDefault(); void submit('save'); }}>
      <fieldset disabled={!session || mutating}>
        <label className="edit-label" htmlFor="fluid-endpoint">Base URL</label>
        <input className={fields} id="fluid-endpoint" autoFocus type="url" required maxLength={2048} value={baseUrl} onChange={e => { edit(); setBaseUrl(e.target.value); }}/>
        <label className="edit-label" htmlFor="fluid-model-id">Model ID</label>
        <input className={fields} id="fluid-model-id" required autoComplete="off" maxLength={200} value={model} onChange={e => { edit(); setModel(e.target.value); }}/>
        <label className="edit-label" htmlFor="fluid-api-key">API key</label>
        <input className={fields} id="fluid-api-key" ref={keyInput} type="password" autoComplete="off" onChange={edit} maxLength={8192}/>
        <p className="text-sm text-slate-600">{session?.connection.hasKey ? 'Leave blank to use the key held by this server for the same endpoint.' : 'The key is held in local server memory. A local provider may allow an empty key.'}</p>
      </fieldset>
      <p role="status" aria-live="polite">{message}</p>
      <div className="dialog-actions flex-wrap">
        {!session && <button type="button" onClick={() => setAttempt(n => n + 1)}>Reload settings</button>}
        {session?.connection.configured && <button type="button" disabled={!!busy} onClick={() => void submit('disconnect')}>Disconnect</button>}
        <button type="button" disabled={!session || !!busy || !baseUrl.trim() || !model.trim()} onClick={() => void submit('test')}>Test connection</button>
        <button className="primary" type="submit" disabled={!session || !!busy}>Save connection</button>
      </div>
    </form>
  </EditorDialog>;
}

export function DocumentTools(props: Props) {
  if (props.tool === 'import') return <ImportDialog onImport={props.onImport} onClose={props.onClose}/>;
  if (props.tool === 'export') return <ExportDialog project={props.project} onClose={props.onClose}/>;
  return <ConnectionDialog onConnection={props.onConnection} onClose={props.onClose}/>;
}
