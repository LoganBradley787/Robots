#!/usr/bin/env node
// One duel for hopper (see hopper.toml): runs the CLI's duel and writes its whole output to
// <out>/<a>__<b>__s<seed>.txt, the same file name and format robots-fleet used, so the old scoring scripts still read it.
// Exits 0 only when the duel finished (its report ends with a hash: line).
// Usage: node scripts/hopper-duel.mjs <out> <a> <b> <seed> <seconds> [extra duel args...]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [out, a, b, seed, seconds, ...rest] = process.argv.slice(2);
if (!out || !a || !b || !seed || !seconds) {
  console.error('usage: node scripts/hopper-duel.mjs <out> <a> <b> <seed> <seconds> [extra duel args...]');
  process.exit(2);
}
// Engine: QuickJS unless extra holds "--engine v8". QuickJS is the default because every baseline so far
// (robots-fleet, the judging runs, the twin bars) ran on it. V8 is faster and fits ram_gb = 1: Node sizes its heap
// to the job's cgroup (1800 s titan duels peaked at 300 to 400 MB under a 1 GB cap). Give a V8 run its own --label.
const extra = [...rest];
let engine = 'quickjs';
const at = extra.indexOf('--engine');
if (at >= 0) {
  engine = extra[at + 1];
  extra.splice(at, 2);
}
if (engine !== 'quickjs' && engine !== 'v8') {
  console.error(`--engine must be quickjs or v8, got ${engine}`);
  process.exit(2);
}
const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/cli');
const args = [a, b, '--engine', engine, '--bounds', 'off', '--seconds', seconds, '--seed', seed, ...extra];
const t0 = Date.now();
// node --import tsx, not npx: no shell needed, so it runs the same on every OS.
const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', 'duel', ...args], { cwd: cli, encoding: 'utf8', maxBuffer: 1 << 30 });
const text = `# machine: ${process.env.HOPPER_MACHINE ?? '?'}   args: ${args.join(' ')}\n${r.stdout ?? ''}${r.stderr ?? ''}`;
mkdirSync(out, { recursive: true });
const file = join(out, `${a}__${b}__s${seed}.txt`);
const done = /^hash: /m.test(text);
writeFileSync(file, `${text}# wall: ${Math.round((Date.now() - t0) / 1000)} s\n`);
if (!done) {
  console.error(`duel did not finish (exit ${r.status}${r.error ? `, ${r.error.message}` : ''}); output in ${file}`);
  process.exit(1);
}
console.log(`${a} vs ${b} seed ${seed}: ${text.match(/^winner: .*$/m)?.[0] ?? 'no winner line'}`);
