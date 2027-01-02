// Wire format shared by the desktop and the optional, separately hosted store.
// No caller-supplied scripts, secrets, provider config, file references or machine IDs.
export const kinds = ["agent", "team", "workspace", "mcp"] as const;
export type Kind = (typeof kinds)[number];
export type Member = { name: string; role: string; instructions: string };
// Package-local indices link stages to reusable roles. No project or bot identifiers cross devices.
export type Crew = {
  members: Member[];
  assignments: number[];
  parallel?: { step: number; member: number; instruction: string }[];
};
export type Step = {
  name: string;
  role: string;
  instruction: string;
  inputs: string;
  checks: string;
  stopWhen: string;
};
export type Product =
  | { kind: "agent"; member: Member }
  | { kind: "team"; members: Member[]; goal: string; outcome: string; askBefore: string }
  | { kind: "workspace"; steps: Step[]; crew?: Crew }
  | { kind: "mcp"; name: string; url: string };
export type Price =
  | { mode: "free" }
  | { mode: "monthly" | "once"; cents: number; checkout: string };
export type Offer = {
  id: string;
  title: string;
  author: string;
  description: string;
  kind: Kind;
  price: Price;
};
export type Package = { title: string; description: string; product: Product };
export type Listing = Offer & { product?: Product };
export const format = "aleph.store/1";
export const maxBytes = 384 * 1024;
type Shape = Record<string, unknown>;
function object(value: unknown, keys: string): Shape {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("object");
  const names = keys.split(" ");
  if (Object.keys(value).length !== names.length || !names.every((k) => Object.hasOwn(value, k)))
    throw Error("keys");
  return value as Shape;
}
function list<T>(data: unknown, max: number, parse: (x: unknown) => T) {
  if (!Array.isArray(data) || data.length < 1 || data.length > max) throw Error("size");
  return data.map(parse);
}
const secret =
  /(?:\b(?:sk-|github_pat_|gh[pousr]_|xox[bpa]-)[\w-]{8,}|\bBearer\s+\S{8,}|(?:api[_ -]?key|token|password|authorization|пароль|токен)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b[A-Za-z]:[\\/]|\/(?:home|Users|mnt|tmp)\/|[^\s@]{1,128}@[^\s@]{1,160}\.\w+)/iu;
export function cleanText(data: unknown, max: number, empty = false): string {
  if (
    typeof data !== "string" ||
    data.length > max ||
    (!empty && !data.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(data) ||
    secret.test(data)
  )
    throw Error("text");
  return data.trim();
}
function title(value: unknown, max = 120) {
  const v = cleanText(value, max);
  if (/[\r\n\u2028\u2029]/.test(v)) throw Error("title");
  return v;
}
export function webUrl(value: unknown, mode: "registry" | "mcp" | "checkout") {
  const raw = title(value, 1024);
  const u = new URL(raw);
  const host = u.hostname.toLowerCase();
  const local = mode === "registry" && u.protocol === "http:" && host === "127.0.0.1";
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    raw.includes("\\") ||
    raw.includes("?") ||
    raw.includes("#") ||
    raw.includes("@")
  )
    throw Error("location");
  if (
    !local &&
    (u.protocol !== "https:" ||
      !host.includes(".") ||
      /^[\d.]+$/.test(host) ||
      host.includes(":") ||
      /\.(local|internal|localdomain|test|localhost|home|lan)\.?$/i.test(host) ||
      host.endsWith(".") ||
      host.startsWith("xn--") ||
      host.includes(".xn--"))
  )
    throw Error("host");
  if (mode === "registry" && u.pathname !== "/") throw Error("registry");
  if (mode === "mcp" && (u.port || /%|\.{2}|\/{2,}/.test(u.pathname))) throw Error("endpoint");
  if (
    mode === "checkout" &&
    (u.port ||
      !/^(?:[a-z0-9-]+\.)?gumroad\.com$|^(?:[a-z0-9-]+\.)?lemonsqueezy\.com$|^buy\.stripe\.com$|^payhip\.com$|^boosty\.to$|^pay\.hotmart\.com$/.test(
        host,
      ) ||
      u.pathname === "/")
  )
    throw Error("checkout");
  return mode === "registry" ? u.origin : u.href;
}
function parseMember(data: unknown): Member {
  const x = object(data, "name role instructions");
  return {
    name: title(x.name, 64),
    role: cleanText(x.role, 500),
    instructions: cleanText(x.instructions, 6000),
  };
}
function parseStep(data: unknown): Step {
  const x = object(data, "name role instruction inputs checks stopWhen");
  return {
    name: title(x.name, 160),
    role: cleanText(x.role, 160, true),
    instruction: cleanText(x.instruction, 6000),
    inputs: cleanText(x.inputs, 4000, true),
    checks: cleanText(x.checks, 6000),
    stopWhen: cleanText(x.stopWhen, 4000, true),
  };
}
export function parseProduct(data: unknown): Product {
  const kind = (data as Shape)?.kind;
  if (kind === "agent") return { kind, member: parseMember(object(data, "kind member").member) };
  if (kind === "workspace") {
    const linked = Object.hasOwn(data as Shape, "crew");
    const x = object(data, linked ? "kind steps crew" : "kind steps");
    const steps = list(x.steps, 64, parseStep);
    if (!linked) return { kind, steps };
    const grouped = !!x.crew && Object.hasOwn(x.crew as Shape, "parallel");
    const crew = object(x.crew, grouped ? "members assignments parallel" : "members assignments");
    const members = list(crew.members, 64, parseMember);
    const assignments = list(crew.assignments, steps.length, (i) => {
      if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= members.length)
        throw Error("role");
      return i;
    });
    const used = new Set(assignments);
    const groups = assignments.map((i) => new Set([i]));
    const parallel = grouped
      ? list(crew.parallel, steps.length * 48, (r) => {
          const { step, member, instruction } = object(r, "step member instruction");
          if (
            typeof step !== "number" ||
            typeof member !== "number" ||
            !Number.isInteger(step) ||
            !Number.isInteger(member) ||
            !groups[step] ||
            !members[member] ||
            groups[step]!.has(member) ||
            groups[step]!.size >= 49
          )
            throw Error("group");
          groups[step]!.add(member);
          used.add(member);
          return { step, member, instruction: cleanText(instruction, 6000) };
        })
      : undefined;
    if (
      assignments.length !== steps.length ||
      used.size !== members.length ||
      new Set(members.map((m) => m.name.toLowerCase())).size !== members.length
    )
      throw Error("roles");
    return { kind, steps, crew: { members, assignments, ...(parallel ? { parallel } : {}) } };
  }
  if (kind === "team") {
    const t = object(data, "kind members goal outcome askBefore");
    const members = list(t.members, 24, parseMember);
    if (new Set(members.map((m) => m.name.toLowerCase())).size !== members.length)
      throw Error("duplicates");
    return {
      kind,
      members,
      goal: cleanText(t.goal, 600),
      outcome: cleanText(t.outcome, 1800),
      askBefore: cleanText(t.askBefore, 1800),
    };
  }
  if (kind === "mcp") {
    const x = object(data, "kind name url");
    const name = title(x.name, 64);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) throw Error("name");
    return { kind, name, url: webUrl(x.url, "mcp") };
  }
  throw Error("type");
}
export function parsePackage(data: unknown): Package {
  const x = object(data, "title description product");
  const result = {
    title: title(x.title),
    description: cleanText(x.description, 750),
    product: parseProduct(x.product),
  };
  if (new TextEncoder().encode(JSON.stringify(result)).length > maxBytes) throw Error("size");
  return result;
}
export function parsePrice(data: unknown): Price {
  const mode = (data as Shape)?.mode;
  if (mode === "free") {
    object(data, "mode");
    return { mode };
  }
  const x = object(data, "mode cents checkout");
  const cents = x.cents;
  if (
    (mode !== "monthly" && mode !== "once") ||
    typeof cents !== "number" ||
    !Number.isSafeInteger(cents) ||
    cents < 1 ||
    cents > 1_000_000
  )
    throw Error("price");
  return { mode, cents, checkout: webUrl(x.checkout, "checkout") };
}
export function parseOffer(input: unknown): Offer {
  const x = object(input, "id title author description kind price");
  if (typeof x.id !== "string" || !/^[a-f0-9-]{36}$/.test(x.id) || !kinds.some((k) => k === x.kind))
    throw Error("offer");
  return {
    id: x.id,
    title: title(x.title),
    author: title(x.author, 80),
    description: cleanText(x.description, 750),
    kind: x.kind as Kind,
    price: parsePrice(x.price),
  };
}
export function decodeFile(text: string) {
  const x = object(JSON.parse(text), "format item");
  if (x.format !== format) throw Error("format");
  return parsePackage(x.item);
}
