# Offline-First Internet Layer (OFIL)

**Disconnect two peers. Let each write once. Reconnect them. Count what crosses the wire.** OFIL is an experimental Node.js messaging layer with local peer discovery, file-backed storage, and optional remote sync. A local network can work without internet access; if the peers lose their link to each other, they store messages separately and reconcile when they reconnect.

[Quick start](#quick-start) · [Benchmark methodology](docs/BENCHMARKS.md) · [Daniel Kilonzi Kimeu](https://github.com/DANIELKILONZI)

## Reproduce a disconnect and rejoin

Alice and Bob start with one shared message. The link goes down, and each writes one new message. Alice reopens her store from disk. When the simulated link comes back, the peers exchange just the two missing message bodies. A second sync sends none.

| Step | What the fixture checks |
| --- | --- |
| Split | Each peer keeps its own new message. |
| Reopen | Alice reloads her offline message from disk. |
| Rejoin | Two message bodies cross the link; both stores converge. |
| Sync again | Zero message bodies cross the link; neither store gains a duplicate. |

```sh
npm ci --ignore-scripts
node examples/partition-and-rejoin.js
```

The example asserts each step and runs in [GitHub Actions](https://github.com/DANIELKILONZI/Offline-First-Internet-Layer/actions/workflows/reconnect.yml). It uses the project's file-backed store and reconciliation engine with a simulated transport, not a physical Wi-Fi outage, live peer discovery or a power-loss test. Temporary stores are removed when it finishes. After dependencies are installed, the example needs no internet or HTTP server.

![OFIL dashboard showing the offline message queue and benchmark controls](https://github.com/user-attachments/assets/17e54aa6-672b-40a5-b2ad-325d3b2af766)

## Quick start

For a single dashboard, run `npm start` after installation. Use the two processes below for a loopback demo.

```bash
git clone https://github.com/DANIELKILONZI/Offline-First-Internet-Layer.git
cd Offline-First-Internet-Layer
npm install

# Run these in separate terminals from the repository root.
PORT=3000 NODE_ID=Alice npm start
PORT=3001 NODE_ID=Bob npm start
```

Open [Alice](http://localhost:3000) and [Bob](http://localhost:3001), then send a message. The same-machine demo uses loopback, so an internet connection isn't needed after setup. This does not benchmark a real Wi-Fi link. Remote sync is optional and requires a configured `REMOTE_URL`.

Run `npm test` to execute the test suite.

## Benchmark results

Existing `BenchmarkRunner` results from a single machine (no network overhead). Treat these as local measurements, not production performance.  
Full methodology: [docs/BENCHMARKS.md](docs/BENCHMARKS.md)

| Metric | Result |
|--------|--------|
| **Write throughput** | **1,706 ops/sec** — WAL append + atomic snapshot |
| **Read throughput** | **50,000 ops/sec** — in-memory Lamport sort |
| **AE convergence** | **1,500 msgs between 2 nodes in 1.2 s** — digest + delta |
| **Bandwidth savings** | **79% less traffic** than naive full resync (warm cluster) |

Run live benchmarks on any running node:

```
GET http://localhost:3000/api/benchmark?writeN=100&readN=50&aeN=50
```

---

## Why it exists

| Problem | Real-world impact |
|---------|-------------------|
| **Unreliable internet** | Messages lost, work interrupted mid-task |
| **Expensive data** | Per-MB costs exclude low-income users entirely |
| **No coverage** | Remote schools, clinics, disaster zones cut off |

Most apps are designed cloud-first and bolt on offline as an afterthought.  
OFIL inverts this: **LAN is primary; cloud is an opportunistic upgrade.**

### Use cases

| Scenario | How OFIL helps |
|----------|----------------|
| 🏫 **Schools** | Teachers share exam papers over classroom Wi-Fi — no SIM card needed |
| 🏪 **Rural businesses** | Orders and invoices flow between devices; sync to the cloud overnight |
| 🚨 **Disaster response** | Field teams coordinate over ad-hoc Wi-Fi when towers are down |

---

## Architecture

```
Node A (your laptop)              Node B (teacher's phone)
        │                                  │
        │◄────── UDP broadcast ───────────►│  peer discovery
        │                                  │
        │──── HTTP POST /receive ─────────►│  message delivery
        │                                  │
        │──── GET  /api/reconcile ────────►│  anti-entropy round 1
        │◄─── { missing, peerIds } ────────│
        │──── POST /api/push ─────────────►│  anti-entropy round 2
        │                                  │
        ▼   internet available?            ▼
   ┌──────────────────────────────────────────┐
   │          Remote sync endpoint            │
   │   (any HTTP server / cloud function)     │
   └──────────────────────────────────────────┘
```

### Module map

| Module | File | Responsibility |
|--------|------|----------------|
| **Store** | `src/store.js` | WAL-durable file-backed store; atomic snapshot; type index |
| **WAL** | `src/wal.js` | NDJSON write-ahead log; crash-safe replay on restart |
| **Query Engine** | `src/query.js` | Secondary indexes on `type`, `sender`, `synced`; 6 filter operators |
| **Discovery** | `src/discovery.js` | Zero-config UDP broadcast peer discovery on the LAN |
| **Messenger** | `src/messenger.js` | Ed25519-signed HTTP message delivery |
| **Router** | `src/router.js` | TTL-based gossip flood with deduplication |
| **Anti-entropy** | `src/antientropy.js` | Digest-based partition healing in 2 HTTP round-trips |
| **SyncEngine** | `src/sync.js` | Connectivity-aware opportunistic cloud sync |
| **EventBus** | `src/eventbus.js` | Typed events; Last-Write-Wins documents; causal graph |
| **Consistency** | `src/consistency.js` | Formal EC/AP/RYW/MR enforcement; session tracking |
| **Clocks** | `src/clock.js`, `src/vclock.js` | Lamport clock; vector clock |
| **CRDTs** | `src/crdt.js` | GCounter (grow-only); ORSet (add-wins) |
| **Identity** | `src/identity.js` | Ed25519 key generation; message signing/verification |
| **Compaction** | `src/compaction.js` | Tombstone GC; store pruning |
| **FailureInjector** | `src/failureinject.js` | Crash, delay, drop, reorder fault decorators for testing |
| **Benchmark** | `src/benchmark.js` | Write/read throughput; AE convergence; bandwidth efficiency |
| **Server** | `src/server.js` | Express REST API + Socket.io real-time push |

---

## With remote cloud sync

```bash
REMOTE_URL=https://your-server.example.com/api/sync npm start
```

Unsynced messages push automatically the moment internet is detected.

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP server port |
| `NODE_ID` | auto UUID | Human-readable node name |
| `DISCOVERY_PORT` | `41234` | UDP port for peer discovery |
| `REMOTE_URL` | *(none)* | Remote sync endpoint |

---

## REST API

### Core

| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/api/status` | Node ID, connectivity tier, peer list |
| `GET`  | `/api/identity` | Ed25519 public key |
| `GET`  | `/api/messages` | All messages (Lamport-ordered) |
| `POST` | `/api/messages` | Create a signed message |
| `POST` | `/api/messages/receive` | Receive a peer message (rate-limited) |
| `GET`  | `/api/peers` | Current peer list |
| `POST` | `/api/sync` | Trigger remote cloud sync |

### Anti-entropy

| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/api/digest` | This node's message ID digest |
| `POST` | `/api/reconcile` | Return the delta for a peer's digest |
| `POST` | `/api/push` | Accept messages pushed by a peer |

### EventBus

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/events` | Publish a typed event |
| `GET`  | `/api/events/:type` | Event history (Lamport-ordered) |
| `GET`  | `/api/events/:type/causal` | Causal lineage graph |
| `GET`  | `/api/docs/:type/:docId` | Latest document state (LWW merge) |

### Storage & diagnostics

| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/api/consistency` | Formal consistency model declaration |
| `POST` | `/api/snapshot` | Flush atomic snapshot + truncate WAL |
| `GET`  | `/api/query` | Secondary-index query engine |
| `GET`  | `/api/benchmark` | Live throughput / convergence benchmark |

### Query examples

**Shorthand** (equality on indexed fields — O(k) index scan):
```
GET /api/query?type=exam&sender=Teacher-Wanjiku&limit=20
```

**Full DSL** (any operator, compound filters, sort, paginate):
```
GET /api/query?q={"filter":[{"field":"lamport","op":"gt","value":100}],"orderBy":"lamport","order":"desc","limit":10}
```

Operators: `eq` `ne` `gt` `gte` `lt` `lte` `contains` `startsWith`  
Indexed fields (fast path): `type` · `sender` · `synced`

```json
{
  "results": [...],
  "count": 5,
  "plan": { "strategy": "index", "field": "type", "estimatedCandidates": 5 }
}
```

### Socket.io events (server → browser)

| Event | Payload | Fired when |
|-------|---------|------------|
| `message:new` | message object | Message created or received from peer |
| `peer:new` | peer object | New peer discovered on LAN |
| `peer:lost` | peer object | Peer timed out |
| `status:change` | `{ online, tier }` | Connectivity tier changed |
| `sync:done` | results array | Cloud sync batch finished |
| `event:new` | event object | EventBus event published |

---

## Message schema

```json
{
  "id":        "550e8400-e29b-41d4-a716-446655440000",
  "content":   "Q1: What is the capital of Kenya?",
  "sender":    "Teacher-Wanjiku",
  "type":      "exam",
  "timestamp": "2026-04-03T08:00:00.000Z",
  "lamport":   42,
  "synced":    false
}
```

`type` can be `general` · `exam` · `business` · `emergency` · or any custom string.

---

## Consistency model

OFIL is an **AP system** (available + partition-tolerant, per CAP theorem).

| Guarantee | Scope | Mechanism |
|-----------|-------|-----------|
| **Eventual Consistency** | Global | Anti-entropy reconciliation + CRDT merge |
| **Read Your Writes** | Session | Lamport high-watermark per session |
| **Monotonic Reads** | Session | `ConsistencyMonitor.checkRead()` |
| **Causal Ordering** | Per event type | Vector clock + `causalGraph()` API |

Full formal spec: [`GET /api/consistency`](http://localhost:3000/api/consistency)  
RFC section: [docs/OFIL-RFC-001.md §8](docs/OFIL-RFC-001.md#8-consistency-model)

---

## Tests

```bash
npm test

```

Suites: Store · WAL · LamportClock · VectorClock · Identity · GCounter · ORSet · Router · AntiEntropy · Compaction · Connectivity · EventBus · SyncEngine · ConsistencyMonitor · FailureInjector · QueryEngine · BenchmarkRunner · HTTP API

---

## Docs

| Document | Description |
|----------|-------------|
| [docs/OFIL-RFC-001.md](docs/OFIL-RFC-001.md) | Full RFC-style protocol specification (message format, discovery, gossip, consistency, security, deployment) |
| [docs/BENCHMARKS.md](docs/BENCHMARKS.md) | Benchmark methodology and full results |
| [docs/DEVTO-ARTICLE.md](docs/DEVTO-ARTICLE.md) | Dev.to article — architecture deep-dive |
| [docs/LINKEDIN-POST.md](docs/LINKEDIN-POST.md) | LinkedIn post variants |
| [CHANGELOG.md](CHANGELOG.md) | Release history |

---

## Author

**Daniel Kimeu** — protocol designer and implementer.

---

## License

MIT