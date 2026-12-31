// What a host in Node takes of the engine, typechecked with no DOM library
// (`tsconfig.node.json`): the declarations name nothing a browser alone has.

import { BatchPool, SessionClient, compileInput, makeRun, runJob, type BatchRecord, type EngineWorker, type RunInput } from '@bardic-inspiration/space/engine';
import { manifest } from '@bardic-inspiration/space/manifest';

export async function play(input: RunInput, seed: string): Promise<BatchRecord> {
  const run = await makeRun(input);
  return runJob(compileInput(run.input), run.hash, seed, null);
}

/** The clients take a worker of the host's own making. */
export const clients = (make: () => EngineWorker) => ({ session: new SessionClient(make), pool: new BatchPool(1, make), core: manifest.coreCommit });
