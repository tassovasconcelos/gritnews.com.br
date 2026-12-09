import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const revision = createHash('sha256')
  .update(readFileSync(new URL('../package-lock.json', import.meta.url)))
  .update(require('vite/package.json').version)
  .digest('hex');

writeFileSync(new URL('../dist/build-release.json', import.meta.url),
  JSON.stringify({ dependencyRevision: revision }) + '\n');
