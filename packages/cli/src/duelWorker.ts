import { parentPort } from 'node:worker_threads';
import { duelHere, type PoolJob, type PoolReply } from './duelPool';

/** A `DuelPool` worker: one duel at a time, each as `duelHere` runs it. */
const port = parentPort;
if (!port) throw new Error('duelWorker.ts runs as a worker thread of a DuelPool');
port.on('message', (job: PoolJob) => {
  void duelHere(job.m, job.opts).then((result) => port.postMessage({ id: job.id, result } satisfies PoolReply));
});
