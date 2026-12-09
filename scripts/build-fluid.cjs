'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const tailwind = require('tailwindcss');

async function build() {
  const root = path.resolve(__dirname, '..');
  const sourceDir = path.join(root, 'web', 'fluid');
  const out = path.join(root, 'web', 'dist');
  await fs.mkdir(out, { recursive: true });
  const theme = await fs.readFile(require.resolve('tailwindcss/theme.css'), 'utf8');
  const preflight = await fs.readFile(require.resolve('tailwindcss/preflight.css'), 'utf8');
  const styles = await Promise.all(['manuscript.css', 'fusion-paper.css', 'fusion-bar.css', 'fusion-bubble.css', 'paper-input.css', 'form-import.css', 'write-mode.css'].map(name => fs.readFile(path.join(sourceDir, name), 'utf8')));
  const compiler = await tailwind.compile('@layer theme, base, utilities; @layer theme {' + theme +
    '} @layer base {' + preflight + '} @tailwind utilities;');
  const files = (await fs.readdir(sourceDir)).filter(file => /\.tsx?$/.test(file));
  const inputs = await Promise.all(files.map(file => fs.readFile(path.join(sourceDir, file), 'utf8')));
  const utilities = compiler.build([...new Set(inputs.join(' ').split(/[\s"'<> `{}]+/))]);
  await fs.writeFile(path.join(out, 'fluid.css'), [utilities, ...styles].join('\n'));
  await esbuild.build({ entryPoints: [path.join(sourceDir, 'entry.tsx')], bundle: true,
    minify: true, legalComments: 'eof', jsx: 'automatic', outfile: path.join(out, 'fluid.js'),
    define: { 'process.env.NODE_ENV': '"production"' } });
}

build().catch(error => { console.error(error); process.exitCode = 1; });
