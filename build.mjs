import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = '/sdcard/htdocs/kompres';
const outbox = '/data/user/0/com.celoext/files/native/home/outbox';

const result = await Bun.build({
  entrypoints: [path.join(root, 'src/app.js')],
  minify: true,
  format: 'iife',
  target: 'browser',
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

let js = await result.outputs[0].text();
js = js.replace(/<\/script/gi, '<\\/script');

const css = await readFile(path.join(root, 'src/style.css'), 'utf8');
const template = await readFile(path.join(root, 'src/index.template.html'), 'utf8');

const html = template
  .replace('/*__CSS__*/', () => css.trim())
  .replace('/*__JS__*/', () => js.trim());

await writeFile(path.join(root, 'index.html'), html);
await writeFile(path.join(outbox, 'kompres.html'), html);
await chmod(path.join(root, 'index.html'), 0o644);
await chmod(path.join(outbox, 'kompres.html'), 0o644);

console.log(`built index.html: ${html.length} bytes (js ${js.length} bytes)`);
