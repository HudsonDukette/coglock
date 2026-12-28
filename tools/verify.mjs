// Verifies js/levels.js against js/solver.js without a browser.
// Checks that every vault's start state can reach the solved state and that
// par === opt + 1 with opt equal to the BFS optimum.
// Run: node tools/verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const sandbox = {};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/solver.js'), 'utf8'), sandbox);
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/levels.js'), 'utf8'), sandbox);
const Solver = sandbox.CoglockSolver;
const levels = sandbox.COGLOCK_LEVELS;

let failed = 0;
const t0 = Date.now();
levels.forEach((lv, i) => {
  const table = Solver.build(lv);
  const opt = table.parFor(lv.start);
  const sol = table.solution(lv.start);
  let state = lv.start.slice();
  let solvedOk = sol !== null;
  if (sol) {
    for (const mv of sol) state = Solver.applyMove(state, lv, mv);
    solvedOk = Solver.isSolved(state);
  }
  const ok = sol !== null && solvedOk && sol.length === opt && lv.opt === opt && lv.par === opt + 1;
  if (!ok) failed += 1;
  console.log(
    (ok ? 'OK   ' : 'FAIL ') + String(i + 1).padStart(2, '0') + '  ' + lv.name.padEnd(18) +
    ' rings=' + JSON.stringify(lv.rings).padEnd(18) +
    ' opt=' + String(opt).padStart(2) + ' par=' + String(lv.par).padStart(2) +
    ' solution=' + (sol ? sol.length : '-') + ' states=' + table.total
  );
});
console.log('\n' + (levels.length - failed) + ' / ' + levels.length + ' vaults verified in ' + (Date.now() - t0) + ' ms');
process.exit(failed ? 1 : 0);
