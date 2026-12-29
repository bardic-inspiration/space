// The real worker scripts in this thread, each a module of its own, behind a
// stand-in for `Worker`: every message is copied as `postMessage` copies it,
// and kept for a test to read.

import { vi } from 'vitest';

export interface Thread {
  script: 'session' | 'batch';
  /** What the page sent it, and what it answered. */
  sent: Record<string, any>[];
  answered: Record<string, any>[];
}

export const threads: Thread[] = [];

/** One script loads at a time: each reads `self` as it is evaluated. */
let loading: Promise<unknown> = Promise.resolve();

class ThreadWorker implements Thread {
  readonly script: Thread['script'];
  readonly sent: Thread['sent'] = [];
  readonly answered: Thread['answered'] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  private readonly scope: { onmessage?: (event: { data: unknown }) => void; postMessage(message: any): void };
  private readonly ready: Promise<unknown>;

  constructor(url: URL | string) {
    this.script = String(url).includes('batch') ? 'batch' : 'session';
    this.scope = {
      postMessage: (message) => {
        const data = structuredClone(message);
        this.answered.push(data);
        queueMicrotask(() => this.onmessage?.({ data }));
      },
    };
    this.ready = loading = loading.then(async () => {
      vi.stubGlobal('self', this.scope);
      vi.resetModules();
      await (this.script === 'batch' ? import('../src/engine/batch.worker.ts') : import('../src/engine/session.worker.ts'));
    });
    threads.push(this);
  }

  postMessage(message: unknown): void {
    const data = structuredClone(message) as Record<string, any>;
    this.sent.push(data);
    void this.ready.then(() => this.scope.onmessage!({ data }));
  }

  terminate(): void {}
}

/** Makes `new Worker` give a thread of this kind. */
export function useThreads(): void {
  threads.length = 0;
  vi.stubGlobal('Worker', ThreadWorker);
}
