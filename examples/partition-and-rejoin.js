'use strict';

// No HTTP server or external network: only the transport is simulated.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const Store = require('../src/store');
const AntiEntropy = require('../src/antientropy');

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'ofil-rejoin-'));
  try {
    const alicePath = join(dir, 'alice.json');
    const bobPath = join(dir, 'bob.json');
    let alice = new Store(alicePath);
    const bob = new Store(bobPath);
    const peer = { nodeId: 'Bob', ip: '127.0.0.1', apiPort: 3001 };
    const bobSync = new AntiEntropy(bob, 'Bob');
    const known = { id: 'shared', sender: 'Alice', content: 'Shared before the split' };
    await alice.save(known);
    await bob.save(known);
    await alice.save({ id: 'from-alice', sender: 'Alice', content: 'Alice wrote offline' });
    await bob.save({ id: 'from-bob', sender: 'Bob', content: 'Bob wrote offline' });

    const ids = async store => (await store.getAll()).map(message => message.id).sort();
    const split = await new AntiEntropy(alice, 'Alice').syncWithPeer(peer, async () => {
      throw new Error('simulated link down');
    });
    assert.deepEqual(split, { received: 0, sent: 0 });
    assert.deepEqual(await ids(alice), ['from-alice', 'shared']);
    assert.deepEqual(await ids(bob), ['from-bob', 'shared']);
    console.log('LINK DOWN: each peer kept its own message.');

    alice = new Store(alicePath);
    assert.deepEqual(await ids(alice), ['from-alice', 'shared']);
    console.log('REOPEN: Alice loaded her offline message from disk.');

    const aliceSync = new AntiEntropy(alice, 'Alice');
    const payloadIds = [];
    async function transport(_host, _port, route, payload) {
      if (route === '/api/reconcile') {
        const missing = await bobSync.missing(payload.ids);
        payloadIds.push(...missing.map(message => message.id));
        return { missing, peerIds: await bobSync.digest() };
      }
      if (route === '/api/push') {
        payloadIds.push(...payload.messages.map(message => message.id));
        return bobSync.reconcile(payload.messages);
      }
      throw new Error('unexpected demo route: ' + route);
    }
    assert.deepEqual(await aliceSync.syncWithPeer(peer, transport), { received: 1, sent: 1 });
    assert.deepEqual(payloadIds.sort(), ['from-alice', 'from-bob']);
    const converged = ['from-alice', 'from-bob', 'shared'];
    assert.deepEqual(await ids(alice), converged);
    assert.deepEqual(await ids(bob), converged);
    console.log('REJOIN: each peer got one missing message; the shared message was not resent.');

    payloadIds.length = 0;
    assert.deepEqual(await aliceSync.syncWithPeer(peer, transport), { received: 0, sent: 0 });
    assert.deepEqual(payloadIds, []);
    assert.deepEqual(await ids(alice), converged);
    assert.deepEqual(await ids(bob), converged);
    console.log('REPEAT: no message bodies transferred and no duplicates.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
