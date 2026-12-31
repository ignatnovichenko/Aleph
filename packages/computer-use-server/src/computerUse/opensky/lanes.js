// Request lanes for the Runtime. Requests on different apps (lane keys) run at the same time. On
// one app, shared requests (pointer-only plans: each gesture is atomic in the helper, so two
// agents' drags alternate gesture by gesture) run together, and any other request runs alone.
// An exclusive request (key null: a foreground action such as drawing with the real mouse or
// bringing an app to the front, a backend whose calls cannot overlap, a request that names no app)
// waits until every lane is idle and holds later requests back. Order is first come, first served:
// a request never overtakes an earlier one it conflicts with. A request whose `signal` aborts while
// it waits leaves the queue without running (its client went away, so nobody would see the result).
export class Lanes {
  constructor() {
    this.waiting = [];
    this.keys = new Map(); // running key -> {n, shared}
    this.active = new Set(); // running entries, for detail()
  }

  // key: the lane (a string), or null for an exclusive request. Settles with fn's result; fn gets
  // {waitedMs}. label names the request in detail() (who runs, who waits).
  run(key, fn, { shared = false, label = null, signal = null } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(cancelled());
      const e = { key: key ?? null, shared: key != null && shared, fn, resolve, reject, label, at: Date.now() };
      if (signal) {
        e.drop = () => {
          const i = this.waiting.indexOf(e);
          if (i < 0) return;
          this.waiting.splice(i, 1);
          reject(cancelled());
          this.pump();
        };
        signal.addEventListener("abort", e.drop, { once: true });
        e.signal = signal;
      }
      this.waiting.push(e);
      this.pump();
    });
  }

  // What runs and what waits, for status and tests.
  snapshot() { return { running: [...this.keys.keys()], waiting: this.waiting.map((e) => e.key) }; }

  // The same with each request's label and since when it runs or waits (ISO time), for /health.
  detail() {
    const row = (e) => ({ lane: e.key ?? "exclusive", label: e.label, since: new Date(e.started ?? e.at).toISOString() });
    return { running: [...this.active].map(row), waiting: this.waiting.map(row) };
  }

  pump() {
    const held = new Set(); // keys of earlier waiting requests: later ones on them keep their turn
    const keep = [];
    for (const e of this.waiting) {
      if (this.keys.has(null) || held.has(null)) { keep.push(e); continue; }
      const r = this.keys.get(e.key);
      const free = e.key === null ? this.keys.size === 0 : !held.has(e.key) && (!r || (r.shared && e.shared));
      if (free) this.start(e);
      else { held.add(e.key); keep.push(e); }
    }
    this.waiting = keep;
  }

  // The lane is free again before the caller hears the result.
  start(e) {
    e.signal?.removeEventListener("abort", e.drop);
    e.started = Date.now();
    this.active.add(e);
    const r = this.keys.get(e.key);
    this.keys.set(e.key, { n: (r?.n ?? 0) + 1, shared: e.shared });
    const done = () => {
      this.active.delete(e);
      const cur = this.keys.get(e.key);
      if (cur.n > 1) cur.n--;
      else this.keys.delete(e.key);
      this.pump();
    };
    const waitedMs = e.started - e.at;
    Promise.resolve().then(() => e.fn({ waitedMs })).then((v) => { done(); e.resolve(v); }, (err) => { done(); e.reject(err); });
  }
}

function cancelled() { return new Error("cancelled while queued: the client went away before its turn, so nothing ran"); }
