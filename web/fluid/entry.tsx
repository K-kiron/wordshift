import { createRoot } from 'react-dom/client';
import App, { openManuscript } from './manuscript';

const root = createRoot(document.getElementById('root')!);
try {
  root.render(<App session={openManuscript()} />);
} catch (error) {
  root.render(<main role="alert"><h1>Open your saved manuscript</h1>
    <p>{error instanceof Error ? error.message : 'The saved document could not be opened.'}</p>
    <a href="/workspace">Open the document workspace and recovery tools</a></main>);
}
