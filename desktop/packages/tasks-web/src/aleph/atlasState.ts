import type { Level } from "./atlasModel.ts";
export type History = { trail: string[]; level: Level; routes?: boolean };
const memory = new Map<string, History>();
export function recallMap(scope: string) {
  return memory.get(scope);
}
export function leaveMap(scope: string) {
  memory.delete(scope);
}
export function saveMap(scope: string, value: History) {
  memory.delete(scope);
  memory.set(scope, value);
  if (memory.size > 12) memory.delete(memory.keys().next().value!);
}
export function showMap(scope: string) {
  if (!memory.has(scope)) saveMap(scope, { trail: [], level: "agent", routes: true });
}
