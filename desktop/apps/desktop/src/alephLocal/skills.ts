// oxlint-disable effecttsgo/node-builtin-import -- Publish a verified local directory using mkdtemp and a same-volume atomic rename.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { containsCredential } from "@t3tools/shared/telemetryScrub";
import { digest, ensureDirectory, inspectBytes, missing, Refused } from "./profiles.ts";

type Part = { name: string; data: Buffer; executable: boolean };
export type Skill = { type: "skill"; revision: string; parts: Part[]; description: string };
const LIMIT = 4 * 1024 * 1024;
function bundle(parts: Part[]): Skill {
  const header = parts.find((p) => p.name === "SKILL.md")?.data;
  if (!header?.length) throw new Refused({ issue: "invalid" });
  const text = header.toString("utf8");
  if (!Buffer.from(text).equals(header) || !text.trim() || text.includes("\0"))
    throw new Refused({ issue: "invalid" });
  const description =
    text
      .match(/^description:\s*(.+)$/im)?.[1]
      ?.trim()
      .replace(/^['"]|['"]$/g, "")
      .slice(0, 125) ?? "";
  const revision = digest(JSON.stringify(parts.map((p) => [p.name, digest(p.data), p.executable])));
  return { type: "skill", parts, revision, description };
}
export function createSkill(name: string, body: string): Skill {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64)
    throw new Refused({ issue: "invalid" });
  if (containsCredential(body)) throw new Refused({ issue: "sensitive" });
  let text = body.trim();
  if (text.startsWith("---")) {
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    if (
      !header ||
      !/^description:\s*\S/m.test(header) ||
      header.match(/^name:\s*['"]?([-\w]+)['"]?\s*$/m)?.[1] !== name
    )
      throw new Refused({ issue: "invalid" });
  } else {
    const description =
      text
        .split("\n")[0]
        ?.replace(/^#+\s*/, "")
        .trim()
        .slice(0, 280) || name;
    text = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${text}`;
  }
  return bundle([{ name: "SKILL.md", data: Buffer.from(text + "\n"), executable: false }]);
}

export async function folderEntries(root: string) {
  const info = await NodeFSP.lstat(root).catch((e: unknown) => {
    if (!missing(e)) throw e;
  });
  if (!info) return null;
  if (!info.isDirectory() || (await NodeFSP.realpath(root)) !== root)
    throw new Refused({ issue: "unreadable" });
  return (await NodeFSP.readdir(root, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

// Copy the complete skill, including scripts, icons and references. Symlinks,
// private material, large trees and executable binaries need manual review.
export async function readSkill(root: string): Promise<Skill | null> {
  const parts: Part[] = [];
  let budget = LIMIT;
  let entries = 0;
  async function visit(name: string, depth: number): Promise<boolean> {
    const dir = await folderEntries(NodePath.join(root, name));
    if (!dir) return false;
    if ((entries += dir.length) > 200 || depth > 8) throw new Refused({ issue: "tooLarge" });
    if (depth > 0 && !dir.length) throw new Refused({ issue: "unsupported" });
    for (const entry of dir) {
      if (entry.name === ".DS_Store") throw new Refused({ issue: "unsupported" });
      if (
        /^(?:\.env\b|\.ssh|\.git|\.aws|\.npmrc|\.netrc|id_rsa|credentials?\b|auth\.json)|\.(?:pem|p12|pfx|key)$/i.test(
          entry.name,
        )
      )
        throw new Refused({ issue: "sensitive" });
      const file = NodePath.join(name, entry.name);
      if (entry.isDirectory()) {
        if (!(await visit(file, depth + 1))) throw new Refused({ issue: "changed" });
      } else {
        if (!entry.isFile()) throw new Refused({ issue: "unreadable" });
        const item = await inspectBytes(NodePath.join(root, file), budget);
        if (!item) throw new Refused({ issue: "changed" });
        budget -= item.bytes.length;
        const text = item.bytes.toString("utf8");
        const binary = text.includes("\0") || !Buffer.from(text).equals(item.bytes);
        if (binary && (!/\.(png|jpe?g|gif|webp|ico)$/i.test(entry.name) || item.mode & 0o100))
          throw new Refused({ issue: "unsupported" });
        if (!binary && containsCredential(text)) throw new Refused({ issue: "sensitive" });
        parts.push({ name: file, data: item.bytes, executable: !!(item.mode & 0o100) });
      }
    }
    return true;
  }
  return (await visit("", 0)) ? bundle(parts) : null;
}

// A fresh directory is fully assembled before it can become visible. Only an
// unchanged directory previously created by Aleph may be swapped out.
export async function installSkill(
  folder: string,
  name: string,
  before: Skill | null,
  after: Skill | null,
) {
  await ensureDirectory(folder);
  const target = NodePath.join(folder, name);
  const stage = await NodeFSP.mkdtemp(NodePath.join(NodePath.dirname(folder), ".aleph-skill-"));
  const old = NodePath.join(NodePath.dirname(folder), ".aleph-old-" + NodeCrypto.randomUUID());
  let moved = false;
  try {
    if (after)
      for (const part of after.parts) {
        const dest = NodePath.join(stage, part.name);
        await ensureDirectory(NodePath.dirname(dest));
        await NodeFSP.writeFile(dest, part.data, {
          flag: "wx",
          mode: part.executable ? 0o700 : 0o600,
        });
      }
    if ((await readSkill(target))?.revision !== before?.revision)
      throw new Refused({ issue: "changed" });
    if (before) {
      await NodeFSP.rename(target, old);
      moved = true;
      if ((await readSkill(old))?.revision !== before.revision)
        throw new Refused({ issue: "changed" });
    }
    if (after) await NodeFSP.rename(stage, target);
  } catch (e) {
    if (moved) await NodeFSP.rename(old, target);
    throw e;
  } finally {
    await NodeFSP.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
  if (moved) await NodeFSP.rm(old, { recursive: true, force: true }).catch(() => {});
}
