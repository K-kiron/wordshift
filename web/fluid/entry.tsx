import { createRoot } from 'react-dom/client';
import App, { openManuscript } from './manuscript';
import { PaperImport } from './paper-import';
import { storageKey } from './form-response';

const root = createRoot(document.getElementById('root')!);
try {
  root.render(location.pathname === '/editor'
    ? <App session={openManuscript()}/>
    : <PaperImport saved={localStorage.getItem(storageKey)}/>);
} catch (error) {
  root.render(<main role="alert"><h1>Open your saved manuscript</h1>
    <p>{error instanceof Error ? error.message : 'The saved document could not be opened.'}</p>
    <a href="/workspace">Open the document workspace and recovery tools</a></main>);
}
