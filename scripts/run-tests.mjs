import { readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const engineDir = path.resolve(process.cwd(), 'src/engine');
const testFiles = readdirSync(engineDir)
  .filter((name) => name.endsWith('.test.ts'))
  .sort();

console.log(`Running ${testFiles.length} LOOKOUT test suites...\n`);

let passedSuites = 0;
const startedAll = performance.now();

for (const file of testFiles) {
  const fullPath = path.join('src/engine', file);
  const t0 = performance.now();
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['tsx', fullPath],
    { stdio: 'inherit', shell: false }
  );
  const elapsed = (performance.now() - t0).toFixed(0);
  if (res.status !== 0) {
    console.error(`\n[FAIL] ${fullPath} exited with status ${res.status} (${elapsed}ms)`);
    process.exit(res.status ?? 1);
  }
  passedSuites++;
  console.log(`[SUITE OK] ${file} (${elapsed}ms)\n`);
}

const totalMs = (performance.now() - startedAll).toFixed(0);
console.log(`All ${passedSuites}/${testFiles.length} LOOKOUT test suites passed in ${totalMs}ms.`);
