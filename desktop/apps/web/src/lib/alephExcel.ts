import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ExcelSelection,
  ExcelChange,
  ExcelReceipt,
  ExcelReadError,
} from "@t3tools/contracts/ipc";

export type { ExcelSelection };
// Available only in the desktop app of the computer serving this project.
// A browser, relay or project open on another host cannot request this user's cells.
export async function excelHere(environmentId: EnvironmentId): Promise<boolean> {
  const bridge = window.desktopBridge;
  if (!bridge?.readExcelSelection || !bridge.applyExcelSelection || !bridge.getHostEnvironmentId)
    return false;
  try {
    return (await bridge.getHostEnvironmentId()) === environmentId;
  } catch {
    return false;
  }
}
const language = () => (document.documentElement.lang.toLowerCase().startsWith("ru") ? "ru" : "en");
function reason(code: ExcelReadError) {
  const copy: Record<ExcelReadError, [string, string]> = {
    unavailable: [
      "Выделение недоступно. Откройте дело на компьютере с Excel или вставьте скопированные строки.",
      "Open this case on the PC running Excel or paste the copied rows.",
    ],
    disabled: [
      "В настройках управления компьютером включите доступ и добавьте Excel в список разрешённых программ.",
      "Enable Computer Use and add Excel to the allowed apps in Settings.",
    ],
    closed: [
      "Откройте книгу в настольном Excel и выделите строки вместе с заголовками.",
      "Open the workbook in desktop Excel and select the rows including their headers.",
    ],
    declined: ["Чтение отменено.", "Reading was cancelled."],
    busy: [
      "Завершите предыдущую сверку Excel или вставьте диапазон вручную.",
      "Finish the previous Excel comparison or paste the range manually.",
    ],
    range: [
      "Выделите один прямоугольный диапазон с заголовками и хотя бы двумя столбцами, до 10 000 ячеек. Уберите скрытые и объединённые ячейки.",
      "Select one range with headers and at least two columns, up to 10,000 cells. Exclude hidden and merged cells.",
    ],
  };
  return new Error(copy[code][language() === "ru" ? 0 : 1]);
}
export async function readExcel(environmentId: EnvironmentId): Promise<ExcelSelection> {
  const bridge = window.desktopBridge;
  if (!bridge?.readExcelSelection || !(await excelHere(environmentId))) throw reason("unavailable");
  const result = await bridge
    .readExcelSelection(language())
    .catch(() => ({ error: "unavailable" as const }));
  if ("error" in result) throw reason(result.error);
  return result.selection;
}
export async function applyExcel(
  environmentId: EnvironmentId,
  selection: ExcelSelection,
  changes: readonly ExcelChange[],
): Promise<ExcelReceipt> {
  const bridge = window.desktopBridge;
  if (!bridge?.applyExcelSelection || !(await excelHere(environmentId)))
    throw reason("unavailable");
  // Unknown after dispatch is categorically different from no input sent.
  return bridge
    .applyExcelSelection(selection.token, changes)
    .catch(() => ({ applied: 0, state: "uncertain" as const }));
}
export function releaseExcel(selection: ExcelSelection): void {
  window.desktopBridge?.releaseExcelSelection?.(selection.token);
}
