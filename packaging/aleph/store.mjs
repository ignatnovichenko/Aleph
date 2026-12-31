// Optional shared registry. Node 26. No card details, marketplace telemetries or third-party SDKs.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { resolve } from "node:path";
import {
  cleanText,
  parsePrice,
  parsePackage,
  maxBytes,
} from "../../packages/tasks-web/src/marketplace/offers.ts";

process.umask(0o077);
const db = new DatabaseSync(resolve(process.env.ALEPH_STORE_DB || "aleph-store.sqlite"));
db.exec(`
PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS sellers(id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, owner_hash TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS listings(
 id TEXT PRIMARY KEY, owner TEXT REFERENCES sellers(id), title TEXT, description TEXT,kind TEXT,
 price TEXT NOT NULL, product TEXT NOT NULL, listed INTEGER DEFAULT 1, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS passes(
 secret TEXT PRIMARY KEY, listing TEXT REFERENCES listings(id), receipt TEXT NOT NULL, expires INTEGER,
 revoked INTEGER DEFAULT 0, UNIQUE(listing,receipt));
CREATE INDEX IF NOT EXISTS catalog_order ON listings(listed,created);
`);
const digest = (s) => createHash("sha256").update(s).digest("hex");
const random = () => randomBytes(32).toString("base64url");
const [action = "serve", who] = process.argv.slice(2);
if (action === "seller") {
  const name = cleanText(who, 80);
  if (/[\r\n]/.test(name)) throw Error("Use a single line for the display name.");
  const key = random();
  db.prepare("INSERT INTO sellers VALUES (?,?,?)").run(randomUUID(), name, digest(key));
  console.log("Save this private publisher key. It is not recoverable.\n" + key);
  db.close();
  process.exit(0);
}
if (action !== "serve") throw Error("Use serve or seller NAME.");
const fields =
  "SELECT l.id, s.name AS author, l.title, l.description, l.kind, l.price FROM listings l JOIN sellers s ON l.owner=s.id ";
const preview = (row) => ({ ...row, price: JSON.parse(row.price) });
const readSeller = (req) => {
  const h = req.headers.authorization;
  if (typeof h !== "string" || !/^Bearer [\w-]{43}$/.test(h)) return null;
  return db.prepare("SELECT id,name FROM sellers WHERE owner_hash=?").get(digest(h.slice(7)));
};
function expiry(now) {
  const t = new Date(now),
    day = t.getUTCDate();
  t.setUTCDate(1);
  t.setUTCMonth(t.getUTCMonth() + 1);
  const end = new Date(t);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  t.setUTCDate(Math.min(day, end.getUTCDate()));
  return t.getTime();
}
const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const send = (code, data = {}) => {
    res.writeHead(code);
    res.end(JSON.stringify(data));
  };
  try {
    if (req.method === "OPTIONS") return send(204);
    const path = req.url;
    if (req.method === "GET" && path === "/v1/catalog") {
      const rows = db
        .prepare(fields + "WHERE l.listed=1 ORDER BY l.created DESC,l.id LIMIT 200")
        .all()
        .map(preview);
      return send(200, { items: rows });
    }
    if (req.method !== "POST" || req.headers["content-type"]?.split(";")[0] !== "application/json")
      return send(404);
    const parts = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes + 4096) return send(413);
      parts.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (path === "/v1/download") {
      const row = db.prepare("SELECT product,price,listed FROM listings WHERE id=?").get(input.id);
      if (!row) return send(404);
      const price = JSON.parse(row.price);
      if (price.mode !== "free") {
        if (typeof input.code !== "string") return send(403);
        const pass = db
          .prepare("SELECT expires FROM passes WHERE listing=? AND secret=? AND revoked=0")
          .get(input.id, digest(input.code));
        if (!pass || (pass.expires !== null && pass.expires <= Date.now())) return send(403);
        return send(200, { product: JSON.parse(row.product), expires: pass.expires });
      }
      if (!row.listed) return send(404);
      return send(200, { product: JSON.parse(row.product), expires: null });
    }
    const seller = readSeller(req);
    if (!seller) return send(401);
    if (path === "/v1/mine") {
      const items = db
        .prepare(fields + "WHERE l.owner=? AND l.listed=1 ORDER BY l.created DESC,l.id LIMIT 200")
        .all(seller.id)
        .map(preview);
      return send(200, { items });
    }
    if (path === "/v1/publish") {
      const item = parsePackage(input.item),
        price = parsePrice(input.price);
      const id = randomUUID();
      const existing = db
        .prepare("SELECT id FROM listings WHERE owner=? AND title=? AND listed=1")
        .get(seller.id, item.title);
      if (existing) return send(409);
      db.prepare(
        "INSERT INTO listings(id,owner,title,description,kind,price,product,created) VALUES(?,?,?,?,?,?,?,?)",
      ).run(
        id,
        seller.id,
        item.title,
        item.description,
        item.product.kind,
        JSON.stringify(price),
        JSON.stringify(item.product),
        Date.now(),
      );
      return send(201, preview(db.prepare(fields + "WHERE l.id=?").get(id)));
    }
    const row = db
      .prepare("SELECT price,listed FROM listings WHERE owner=? AND id=?")
      .get(seller.id, input.id);
    if (!row) return send(404);
    if (path === "/v1/withdraw") {
      db.prepare("UPDATE listings SET listed=0 WHERE id=?").run(input.id);
      return send(200, { removed: true });
    }
    // Manual fulfillment. A checkout URL, a screenshot or a buyer-supplied reference is not proof of payment.
    if (path === "/v1/issue" || path === "/v1/revoke") {
      const receipt = cleanText(input.receipt, 120);
      const ref = digest(receipt);
      if (path === "/v1/revoke") {
        const r = db
          .prepare("UPDATE passes SET revoked=1 WHERE listing=? AND receipt=?")
          .run(input.id, ref);
        return send(r.changes ? 200 : 404, { revoked: !!r.changes });
      }
      if (!row.listed || input.confirmed !== true) return send(403);
      const price = JSON.parse(row.price);
      if (price.mode === "free") return send(400);
      const code = random();
      const expires = price.mode === "monthly" ? expiry(Date.now()) : null;
      const inserted = db
        .prepare("INSERT OR IGNORE INTO passes(secret,listing,receipt,expires) VALUES(?,?,?,?)")
        .run(digest(code), input.id, ref, expires);
      if (!inserted.changes) return send(409);
      return send(201, { code, expires });
    }
    return send(404);
  } catch {
    return send(400);
  }
});
server.listen(Number(process.env.PORT ?? 7731), "127.0.0.1", () =>
  console.log("Aleph Store listening on loopback. Use a TLS proxy for other devices."),
);
