import { vi } from "vitest";

type Store = typeof import("../src/store");
type Visibility = typeof import("../src/visibility");
/** What the app hands to webxdc.sendUpdate() */
type Update = {
  payload: unknown;
  document?: string;
  summary?: string;
  info?: string;
};

export interface Peer {
  store: Store;
  vis: Visibility;
  /** Hold back this peer's sends and receives until online() */
  offline(): void;
  online(): Promise<void>;
}

/** Let queued cleanups (and the updates they send) run to completion. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/**
 * An in-memory chat. Every join() loads a fresh copy of the real store module
 * wired to the chat's update log, so tests exercise the shipped code on several
 * peers. Joining replays the whole log, like (re)opening the app does.
 */
export function makeRoom() {
  const log: Update[] = [];
  const deliverAll = new Set<() => void>();

  async function join(name: string): Promise<Peer> {
    let connected = true;
    let seen = 0;
    let listener: (u: Update) => void = () => {};
    const outbox: Update[] = [];
    const deliver = () => {
      while (connected && seen < log.length) listener(log[seen++]);
    };
    const send = (u: Update) => {
      log.push(JSON.parse(JSON.stringify(u)));
      for (const d of deliverAll) d();
    };
    (window as unknown as { webxdc: unknown }).webxdc = {
      selfAddr: `${name}@example.com`,
      selfName: name,
      setUpdateListener: (cb: (u: Update) => void) => {
        listener = cb;
        deliver();
        deliverAll.add(deliver);
        return Promise.resolve();
      },
      sendUpdate: (u: Update) => (connected ? send(u) : outbox.push(u)),
    };
    vi.resetModules();
    const store = await import("../src/store");
    const vis = await import("../src/visibility");
    await settle();
    return {
      store,
      vis,
      offline: () => {
        connected = false;
      },
      online: async () => {
        connected = true;
        deliver();
        outbox.splice(0).forEach(send);
        await settle();
      },
    };
  }

  return { join, log };
}
