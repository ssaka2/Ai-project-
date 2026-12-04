import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { reviewServer } from './server.ts';

test('review decisions are same-origin, single-use and survive restart', async () => {
  const dir = await mkdtemp(join(tmpdir(),'reviews-'));
  try {
    for (const first of [true,false]) {
      const server = reviewServer(join(dir,'test.sqlite'));
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      try {
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        const url = 'http://127.0.0.1:' + address.port;
        const page = await (await fetch(url)).text();
        assert.ok(page.includes(first ? '3 of 3' : '2 of 3'));
        if (!first) { assert.ok(page.includes('Reviewed · supported')); continue; }
        const submit = (origin: string) => fetch(url + '/answers/1/supported', {
          method:'POST', redirect:'manual', headers:{origin}
        });
        assert.equal((await submit('https://example.org')).status,403);
        const results = await Promise.all([submit(url),submit(url)]);
        assert.deepEqual(results.map(r => r.status).sort(),[303,409]);
      } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
});
