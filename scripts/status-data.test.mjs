import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve('scripts/status-data.sh');
const { GH_TOKEN, GITHUB_ACTIONS, ...env } = process.env;

function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'status-data-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'remote.git');
  const work = path.join(root, 'work');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['init', '-q', work]);
  const run = (cmd, dir, from = remote) =>
    spawnSync('bash', [SCRIPT, cmd, from, dir], { cwd: work, env, encoding: 'utf8' });
  // `save` pushes whatever is in the directory, like anyone with write access could.
  const push = (files, links = {}) => {
    const dir = mkdtempSync(path.join(root, 'push-'));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), text);
    }
    for (const [file, target] of Object.entries(links)) symlinkSync(target, path.join(dir, file));
    const res = run('save', dir);
    assert.equal(res.status, 0, res.stderr);
  };
  return { work, run, push };
}

const HISTORY = {
  'history.json': '{"days":{}}\n',
  'sla.json': '{"months":{}}\n',
  'status.json': '{}\n',
  'detected-incidents.json': '{"incidents":[]}\n',
  'checks/2026-11.ndjson': '{"t":"a"}\n',
  'checks/2026-12.ndjson': '{"t":"b"}\n{"t":"c"}\n',
};

test('what save pushes, restore brings back unchanged', (t) => {
  const { work, run, push } = setup(t);
  push(HISTORY);
  const res = run('restore', 'site/data');
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /::warning::/);
  for (const [file, text] of Object.entries(HISTORY)) {
    assert.equal(readFileSync(path.join(work, 'site/data', file), 'utf8'), text);
  }
});

test('files check.mjs does not write are left out, with a warning', (t) => {
  const { work, run, push } = setup(t);
  push({ ...HISTORY, 'index.html': '<script>1</script>', 'checks/x.html': 'x', 'checks/2026-12.ndjson.html': 'x' });
  const res = run('restore', 'site/data');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.match(/::warning::/g).length, 3);
  assert.ok(!existsSync(path.join(work, 'site/data/index.html')));
  assert.deepEqual(readdirSync(path.join(work, 'site/data/checks')).sort(), ['2026-11.ndjson', '2026-12.ndjson']);
});

test('a symlink is left out even under an expected name', (t) => {
  const { work, run, push } = setup(t);
  push(HISTORY, { 'checks/2026-10.ndjson': '../../../.git/config' });
  const res = run('restore', 'site/data');
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /::warning::.*120000/);
  assert.ok(!existsSync(path.join(work, 'site/data/checks/2026-10.ndjson')));
});

test('a missing branch starts fresh', (t) => {
  const { work, run } = setup(t);
  const res = run('restore', 'site/data');
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(readdirSync(path.join(work, 'site/data')), []);
});

test('an unreachable remote fails instead of starting fresh', (t) => {
  const { run } = setup(t);
  assert.equal(run('restore', 'site/data', '/nonexistent/remote.git').status, 1);
});

test('a branch without history.json fails', (t) => {
  const { run, push } = setup(t);
  push({ 'sla.json': '{}\n' });
  assert.equal(run('restore', 'site/data').status, 1);
});
