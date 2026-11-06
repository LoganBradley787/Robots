import { parentPort, workerData } from 'node:worker_threads';
import { duelHere, type PoolJob, type PoolReply } from './duelPool';

/** A `DuelPool` worker: one duel at a time, each as `duelHere` runs it. */
const port = parentPort;
if (!port) throw new Error('duelWorker.ts runs as a worker thread of a DuelPool');
// Bumped every tick, so the pool can tell a duel that runs from one that hangs.
const beat = (workerData as { beat: Int32Array }).beat;
port.on('message', (job: PoolJob) => {
  void duelHere(job.m, job.opts, undefined, () => Atomics.add(beat, 0, 1)).then((result) => port.postMessage({ id: job.id, result } satisfies PoolReply));
});
