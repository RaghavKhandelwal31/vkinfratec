import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { injectSwBuildAssets } from '../src/shared/swPrecache';

function createSwHarness(
  swSource: string,
  initialCaches: Record<string, Record<string, { body: string; status?: number }>>,
  networkHandler: (url: string, init?: RequestInit) => Promise<Response>
) {
  const store = new Map<string, Map<string, Response>>();
  for (const [cacheName, entries] of Object.entries(initialCaches)) {
    const m = new Map<string, Response>();
    for (const [k, v] of Object.entries(entries)) {
      m.set(k, new Response(v.body, { status: v.status ?? 200 }));
    }
    store.set(cacheName, m);
  }

  const keyFromReq = (req: RequestInfo | URL) => {
    const raw = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    return new URL(raw, 'https://vkinfratec.test').pathname;
  };

  const cachesApi = {
    async open(name: string) {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map();
        store.set(name, bucket);
      }
      return {
        async put(req: RequestInfo | URL, res: Response) {
          bucket!.set(keyFromReq(req), res.clone());
        },
        async match(req: RequestInfo | URL) {
          const hit = bucket!.get(keyFromReq(req));
          return hit ? hit.clone() : undefined;
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name: string) {
      return store.delete(name);
    },
    async match(req: RequestInfo | URL) {
      const k = keyFromReq(req);
      for (const bucket of store.values()) {
        const hit = bucket.get(k);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };

  const listeners: Record<string, Array<(e: unknown) => void>> = {};
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const sandbox = {
    URL,
    Request,
    Response,
    Promise,
    Set,
    Array,
    caches: cachesApi,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return networkHandler(url, init);
    },
    self: {
      location: { origin: 'https://vkinfratec.test' },
      addEventListener(type: string, fn: (e: unknown) => void) {
        (listeners[type] ??= []).push(fn);
      },
      skipWaiting() {
        skipWaitingCalled = true;
      },
      clients: {
        claim() {
          clientsClaimCalled = true;
        },
      },
    },
  };

  vm.runInNewContext(swSource, sandbox);

  async function dispatchExtendable(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners[type] ?? []) {
      fn({
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
    }
    await Promise.all(waits);
  }

  async function dispatchFetch(
    pathname: string,
    mode: RequestMode = 'same-origin'
  ): Promise<Response | null> {
    let resolved: Promise<Response> | null = null;
    const req = { url: `https://vkinfratec.test${pathname}`, method: 'GET', mode } as Request;
    for (const fn of listeners['fetch'] ?? []) {
      fn({
        request: req,
        respondWith(p: Promise<Response>) {
          resolved = p;
        },
      });
    }
    return resolved ? await (resolved as Promise<Response>) : null;
  }

  return {
    store,
    dispatchExtendable,
    dispatchFetch,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClientsClaimed: () => clientsClaimCalled,
  };
}

describe('Service Worker precache & offline update', () => {
  it('injects built JS/CSS assets into sw.js template and refuses missing placeholder', () => {
    const rawSw = readFileSync(resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
    const injected = injectSwBuildAssets(rawSw, ['/assets/index-new.js', '/assets/index-new.css']);
    expect(injected).toContain('/assets/index-new.js');
    expect(injected).toContain('/assets/index-new.css');
    expect(() => injectSwBuildAssets('const x = 1;', ['/assets/a.js'])).toThrow();
  });

  it('precaches JS/CSS with reload cache mode, deletes old cache on activate, and serves updated shell offline', async () => {
    const rawSw = readFileSync(resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
    const builtSw = injectSwBuildAssets(rawSw, ['/assets/index-new.js', '/assets/index-new.css']);
    const fetchedInit: Array<{ url: string; cache?: RequestCache }> = [];
    let serverOnline = true;

    const harness = createSwHarness(
      builtSw,
      {
        'vk-ledger-shell-v11': {
          '/': { body: '<script src="/assets/index-old.js"></script>' },
          '/assets/index-old.js': { body: 'console.log("old")' },
        },
      },
      async (input, init) => {
        if (!serverOnline) throw new Error('ERR_CONNECTION_REFUSED');
        const pathname = new URL(input, 'https://vkinfratec.test').pathname;
        fetchedInit.push({ url: pathname, cache: init?.cache });
        const responses: Record<string, string> = {
          '/': '<script src="/assets/index-new.js"></script><link href="/assets/index-new.css">',
          '/index.html': '<script src="/assets/index-new.js"></script><link href="/assets/index-new.css">',
          '/manifest.webmanifest': '{"name":"VK Infratec"}',
          '/icon.svg': '<svg></svg>',
          '/assets/index-new.js': 'console.log("new-bundle")',
          '/assets/index-new.css': 'body{color:black}',
        };
        return new Response(responses[pathname] ?? 'not found', {
          status: pathname in responses ? 200 : 404,
        });
      }
    );

    await harness.dispatchExtendable('install');
    expect(harness.wasSkipWaitingCalled()).toBe(true);
    expect(fetchedInit.every((f) => f.cache === 'reload')).toBe(true);

    await harness.dispatchExtendable('activate');
    expect(harness.wasClientsClaimed()).toBe(true);
    const activeCacheName = rawSw.match(/CACHE_NAME\s*=\s*'([^']+)'/)?.[1];
    expect(activeCacheName).toBeTruthy();
    expect(harness.store.has('vk-ledger-shell-v11')).toBe(false);
    expect(harness.store.has(activeCacheName!)).toBe(true);

    // Stop server completely and reload
    serverOnline = false;
    const navRes = await harness.dispatchFetch('/', 'navigate');
    expect(navRes?.status).toBe(200);
    expect(await navRes?.text()).toContain('/assets/index-new.js');

    const jsRes = await harness.dispatchFetch('/assets/index-new.js');
    expect(jsRes?.status).toBe(200);
    expect(await jsRes?.text()).toBe('console.log("new-bundle")');

    const cssRes = await harness.dispatchFetch('/assets/index-new.css');
    expect(cssRes?.status).toBe(200);
    expect(await cssRes?.text()).toBe('body{color:black}');

    // Old bundle from v11 is cleanly gone
    const oldRes = await harness.dispatchFetch('/assets/index-old.js').catch(() => null);
    expect(oldRes).toBeNull();
  });
});
