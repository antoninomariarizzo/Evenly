import type { Snapshot } from "./types";
import { decimal, validDate } from "./money";
export function exportRows(state: Snapshot, start: string) {
  validDate(start);
  return state.expenses
    .filter((e) => e.date >= start)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((e) => ({
      date: new Date(e.date + "T00:00:00Z"),
      description: e.description,
      amount: Number(decimal(BigInt(e.amount), e.currency)),
      currency: e.currency,
    }));
}
export async function expenseWorkbook(
  state: Snapshot,
  start: string,
  language: "en" | "it",
) {
  const rows = exportRows(state, start);
  if (!rows.length)
    throw new Error("No expenses match the selected start date.");
  const module = await import("exceljs/dist/exceljs.min.js");
  const Excel = module.default;
  const book = new Excel.Workbook();
  const sheet = book.addWorksheet(language === "it" ? "Spese" : "Expenses");
  sheet.addRow(
    language === "it"
      ? ["Data spesa", "Descrizione", "Importo", "Valuta"]
      : ["Expense date", "Description", "Amount", "Currency"],
  );
  sheet.columns = [{ width: 16 }, { width: 52 }, { width: 18 }, { width: 12 }];
  for (const row of rows) {
    const r = sheet.addRow([
      row.date,
      row.description,
      row.amount,
      row.currency,
    ]);
    r.getCell(1).numFmt = "dd/mm/yyyy";
    r.getCell(3).numFmt = "0.00";
  }
  sheet.eachRow((row) => {
    row.font = { name: "Arial", size: 11 };
  });
  sheet.getRow(1).font = { name: "Arial", size: 11, bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  return new Uint8Array(await book.xlsx.writeBuffer());
}
export function exportFilename(name: string, start: string) {
  return `${name.replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 80)}-${start}.xlsx`;
}
