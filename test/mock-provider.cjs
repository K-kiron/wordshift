'use strict';

// Test fixture only: deterministic text for browser integration, never a model substitute.
const http = require('node:http');

function createMockProvider() {
  return http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'wordshift-test' }] })); return; }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); res.end('{}'); return; }
    try {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 768 * 1024) throw new Error('Too large'); }
      const request = JSON.parse(body);
      const document = JSON.parse(request.messages.find(message => message.role === 'user').content);
      if (Array.isArray(document.fixedPassages)) {
        const gaps = Array(document.fixedPassages.length + 1).fill('');
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ separator: ' ', gaps }) } }] }));
        return;
      }
      if (Array.isArray(document.groupSizes)) {
        const words = document.previousDraft.trim().split(/\s+/u);
        let index = 0;
        const groups = document.groupSizes.map(size => Array.from({ length: size }, () => words[index++ % words.length]));
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ separator: ' ', groups }) } }] }));
        return;
      }
      if (typeof document.candidate === 'string' && Array.isArray(document.cards)) {
        const cards = document.cards.map(({ id, source, lockedWording }) => {
          const preserved = document.candidate.includes(source);
          return { id, preserved, quote: preserved ? (lockedWording || source) : '' };
        });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ cards }) } }] }));
        return;
      }
      if (typeof document.text === 'string' && !document.sections) {
        const sentences = [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(document.text)];
        const variants = [1, 2, 3].map(length =>
          length < sentences.length ? sentences.slice(0, length).map(part => part.segment).join('').trim() : '');
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ variants }) } }] }));
        return;
      }
      const sections = document.sections.filter(section => !section.locked).map(section => {
        const source = section.text.trim().split(/\s+/).filter(Boolean);
        const target = section.target;
        if (!target) return { id: section.id, text: '' };
        const words = source.length ? source : ['This', 'section', 'has', 'no', 'source', 'text.'];
        const rewritten = Array.from({ length: target }, (_, index) => words[index % words.length]);
        rewritten[rewritten.length - 1] = rewritten.at(-1).replace(/[.,;:!?]*$/, '.');
        return { id: section.id, text: rewritten.join(' ') };
      });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ sections }) } }], usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 } }));
    } catch { res.writeHead(400); res.end(JSON.stringify({ error: { message: 'Invalid test request.' } })); }
  });
}

if (require.main === module) {
  const server = createMockProvider();
  server.on('error', () => { console.error('Could not start the test provider.'); process.exitCode = 1; });
  server.listen(8788, '127.0.0.1', () => console.log('Test provider: http://127.0.0.1:8788/v1 (model wordshift-test; blank key)'));
}

module.exports = { createMockProvider };
