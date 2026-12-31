// Workers a test answers by hand, so that it decides what arrives and when:
// nothing here waits on a clock. A handler is kept after the client takes it
// off, so a reply can be delivered late to a worker that was stopped.

export interface Sent {
  type: string;
  id: number;
  hash: string;
  seed?: string;
  input?: unknown;
}

export class HandWorker {
  readonly sent: Sent[] = [];
  terminated = 0;
  private readonly messages: ((event: { data: unknown }) => void)[] = [];
  private readonly errors: ((event: { message: string }) => void)[] = [];

  set onmessage(handler: ((event: { data: unknown }) => void) | null) {
    if (handler) this.messages.push(handler);
  }

  set onerror(handler: ((event: { message: string }) => void) | null) {
    if (handler) this.errors.push(handler);
  }

  postMessage(message: Sent): void {
    this.sent.push(message);
  }

  terminate(): void {
    this.terminated += 1;
  }

  /** What it was last sent. */
  get last(): Sent {
    return this.sent.at(-1)!;
  }

  /** Delivers a reply to every handler this worker was ever given. */
  reply(data: Record<string, unknown>): void {
    for (const handler of [...this.messages]) handler({ data });
  }

  /** Answers what it was last sent. */
  answer(data: Record<string, unknown>): void {
    this.reply({ id: this.last.id, ...data });
  }

  fail(message: string): void {
    for (const handler of [...this.errors]) handler({ message });
  }
}

/** A factory for a client, and the workers it has made, in order. */
export function handWorkers() {
  const made: HandWorker[] = [];
  const make = () => {
    made.push(new HandWorker());
    return made.at(-1) as unknown as Worker;
  };
  return { made, make };
}

/** How a promise stands once everything already settled has been heard. */
export async function standing(promise: Promise<unknown>): Promise<'pending' | 'resolved' | 'rejected'> {
  let state: 'pending' | 'resolved' | 'rejected' = 'pending';
  promise.then(() => { state = 'resolved'; }, () => { state = 'rejected'; });
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  return state;
}
