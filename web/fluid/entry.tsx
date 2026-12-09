import { createRoot } from 'react-dom/client';
import App, { openManuscript } from './manuscript';
import { FormImport } from './form-import';
import { storageKey } from './form-response';

const root = createRoot(document.getElementById('root')!);
try {
  const saved = localStorage.getItem(storageKey);
  root.render(location.pathname === '/import' || (location.pathname === '/' && saved === null)
    ? <FormImport saved={saved}/>
    : <App session={openManuscript()}/>);
} catch (error) {
  root.render(<main role="alert"><h1>Open your saved manuscript</h1>
    <p>{error instanceof Error ? error.message : 'The saved document could not be opened.'}</p>
    <a href="/workspace">Open the document workspace and recovery tools</a></main>);
}
