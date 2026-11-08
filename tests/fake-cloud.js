// In-memory stand-in for wx-server-sdk, so the real cloud function code can run in Node.
// It follows the cloud database behaviour that matters for correctness:
//   - doc().get() on a missing id throws, it does not return empty data
//   - add() with an existing _id throws
//   - get() defaults to 100 rows on the server SDK
//   - a transaction's collection() offers only doc() and add(), not where()
//   - writes are serialized per call, like single-document updates on the server
const Module = require('module');
const path = require('path');

class Cmd { constructor(fn, kind) { this.test = fn; this.kind = kind; } and(o) { return new Cmd((v) => this.test(v) && o.test(v), 'and'); } or(o) { return new Cmd((v) => this.test(v) || o.test(v), 'or'); } }
const cmp = (v) => (v instanceof Date ? v.getTime() : v);
const command = {
  gt: (x) => new Cmd((v) => v !== undefined && v !== null && cmp(v) > cmp(x)),
  gte: (x) => new Cmd((v) => v !== undefined && v !== null && cmp(v) >= cmp(x)),
  lt: (x) => new Cmd((v) => v !== undefined && v !== null && cmp(v) < cmp(x)),
  lte: (x) => new Cmd((v) => v !== undefined && v !== null && cmp(v) <= cmp(x)),
  eq: (x) => new Cmd((v) => JSON.stringify(v) === JSON.stringify(x)),
  neq: (x) => new Cmd((v) => cmp(v) !== cmp(x)),
  in: (a) => new Cmd((v) => a.includes(v)),
  nin: (a) => new Cmd((v) => !a.includes(v)),
  exists: (b) => new Cmd((v) => (v !== undefined) === b),
  size: (n) => new Cmd((v) => Array.isArray(v) && v.length === n),
  or: (...a) => {
    const list = Array.isArray(a[0]) ? a[0] : a;
    if (list[0] instanceof Cmd) return new Cmd((v) => list.some((c) => c.test(v)));
    return { $or: list };
  },
  and: (...a) => { const list = Array.isArray(a[0]) ? a[0] : a; return { $and: list }; },
  inc: (n) => ({ $inc: n }),
  set: (v) => ({ $set: v }),
  push: (v) => ({ $push: v }),
  remove: () => ({ $remove: true }),
};
const getPath = (o, k) => k.split('.').reduce((a, p) => (a === undefined || a === null ? undefined : a[p]), o);
function rejectUndefined(o, where) {
  if (o === undefined) throw new Error(`invalid ${where}: undefined`);
  if (o && typeof o === 'object' && !(o instanceof Date) && !(o instanceof RegExp) && !(o instanceof Cmd)) {
    for (const [k, v] of Object.entries(o)) { if (v === undefined) throw new Error(`invalid ${where}: field ${k} is undefined`); rejectUndefined(v, where); }
  }
}
function matches(doc, where) {
  if (!where) return true;
  if (where.$or) return where.$or.some((w) => matches(doc, w));
  if (where.$and) return where.$and.every((w) => matches(doc, w));
  return Object.entries(where).every(([k, cond]) => {
    const v = getPath(doc, k);
    if (cond instanceof Cmd) return cond.test(v);
    if (cond instanceof RegExp) return typeof v === 'string' && cond.test(v);
    if (cond === null) return v === null || v === undefined;
    return cmp(v) === cmp(cond);
  });
}
const clone = (x) => (x === undefined ? x : structuredClone(x));
function applyUpdate(doc, data) {
  for (const [k, val] of Object.entries(data)) {
    const parts = k.split('.');
    let o = doc;
    for (const p of parts.slice(0, -1)) { if (typeof o[p] !== 'object' || o[p] === null) o[p] = {}; o = o[p]; }
    const f = parts[parts.length - 1];
    if (val && val.$inc !== undefined) o[f] = (Number(o[f]) || 0) + val.$inc;
    else if (val && val.$remove) delete o[f];
    else if (val && val.$push !== undefined) o[f] = [...(o[f] || []), ...[].concat(val.$push)];
    else if (val && typeof val === 'object' && '$set' in val) o[f] = clone(val.$set);
    else if (val && typeof val === 'object' && !(val instanceof Date) && !Array.isArray(val)) { o[f] = o[f] && typeof o[f] === 'object' ? o[f] : {}; applyUpdate(o[f], val); } else o[f] = clone(val);
  }
}
let seq = 0;
class Query {
  constructor(store, name, where) { this.store = store; this.name = name; this.w = where; this.sorts = []; this.sk = 0; this.lim = 100; this.fields = null; }
  where(w) { rejectUndefined(w, 'where'); const q = new Query(this.store, this.name, w); q.sorts = this.sorts; return q; }
  orderBy(k, d) { this.sorts.push([k, d]); return this; }
  skip(n) { this.sk = n; return this; }
  limit(n) { this.lim = Math.min(n, 1000); return this; }
  field(f) { this.fields = f; return this; }
  rows() {
    const t = this.store.table(this.name);
    let r = [...t.values()].filter((d) => matches(d, this.w));
    for (const [k, d] of [...this.sorts].reverse()) {
      r.sort((a, b) => {
        const x = cmp(getPath(a, k)); const y = cmp(getPath(b, k));
        if (x === y) return 0;
        if (x === undefined || x === null) return d === 'desc' ? 1 : -1;
        if (y === undefined || y === null) return d === 'desc' ? -1 : 1;
        return (x < y ? -1 : 1) * (d === 'desc' ? -1 : 1);
      });
    }
    return r;
  }
  async get() { this.store.beat(); return { data: clone(this.rows().slice(this.sk, this.sk + this.lim)) }; }
  async count() { this.store.beat(); return { total: this.rows().length }; }
  async update({ data }) { rejectUndefined(data, 'update'); this.store.beat(); const r = this.rows(); for (const d of r) applyUpdate(d, data); return { stats: { updated: r.length } }; }
  async remove() { this.store.beat(); const r = this.rows(); const t = this.store.table(this.name); for (const d of r) t.delete(d._id); return { stats: { removed: r.length } }; }
}
class Collection extends Query {
  constructor(store, name) { super(store, name, null); }
  doc(id) {
    const { store, name } = this;
    return {
      async get() { store.beat(); const d = store.table(name).get(id); if (!d) { const e = new Error(`document.get:fail document with _id ${id} does not exist`); e.errMsg = e.message; throw e; } return { data: clone(d) }; },
      async update({ data }) { rejectUndefined(data, 'update'); store.beat(); const d = store.table(name).get(id); if (!d) return { stats: { updated: 0 } }; applyUpdate(d, data); return { stats: { updated: 1 } }; },
      async set({ data }) { rejectUndefined(data, 'set'); store.beat(); store.table(name).set(id, { _id: id, ...clone(data) }); return { stats: { updated: 1 } }; },
      async remove() { store.beat(); return { stats: { removed: store.table(name).delete(id) ? 1 : 0 } }; },
    };
  }
  async add({ data }) {
    rejectUndefined(data, 'add');
    this.store.beat();
    const t = this.store.table(this.name);
    const id = data._id || `id_${++seq}_${Math.random().toString(36).slice(2, 10)}`;
    if (t.has(id)) { const e = new Error(`E11000 duplicate key error: ${id}`); e.errMsg = e.message; throw e; }
    t.set(id, { ...clone(data), _id: id });
    return { _id: id };
  }
}
class Store {
  constructor() { this.tables = new Map(); this.ops = 0; this.failNext = 0; }
  table(n) { if (!this.tables.has(n)) this.tables.set(n, new Map()); return this.tables.get(n); }
  beat() { this.ops++; if (this.failNext > 0) { this.failNext--; throw new Error('simulated database outage'); } }
  rows(n) { return [...this.table(n).values()]; }
  reset() { this.tables.clear(); this.failNext = 0; }
}
const store = new Store();
const database = () => ({
  collection: (n) => new Collection(store, n),
  command,
  RegExp: ({ regexp, options }) => new RegExp(regexp, options || ''),
  serverDate: () => new Date(),
  createCollection: async (n) => { store.table(n); return { errCode: 0 }; },
  startTransaction: async () => {
    const snapshot = new Map([...store.tables].map(([k, t]) => [k, new Map([...t].map(([i, d]) => [i, clone(d)]))]));
    return {
      collection: (n) => { const c = new Collection(store, n); return { doc: c.doc.bind(c), add: c.add.bind(c) }; }, // where() deliberately absent
      commit: async () => {},
      rollback: async () => { store.tables = snapshot; },
    };
  },
});
let wx = { OPENID: '' };
const fake = {
  DYNAMIC_CURRENT_ENV: 'test', init() {}, database, getWXContext: () => wx,
  openapi: { security: { msgSecCheck: async () => ({ errCode: 0 }) } },
  getTempFileURL: async ({ fileList }) => ({ fileList: fileList.map((f) => ({ fileID: f, tempFileURL: f })) }),
  cloudPay: {},
};
const resolve = Module._resolveFilename;
const FAKE_PATH = path.join(__dirname, 'fake-cloud.js');
Module._resolveFilename = function (req, ...rest) { return req === 'wx-server-sdk' ? FAKE_PATH : resolve.call(this, req, ...rest); };
module.exports = Object.assign(fake, { __store: store, as: (openid) => { wx = { OPENID: openid || '', APPID: 'wx13aa818411470489', ENV: 'cloud1-test' }; } });
