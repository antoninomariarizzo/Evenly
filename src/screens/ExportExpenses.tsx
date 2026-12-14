import React, { useState } from "react";
import { Button, Field, Notice } from "../components/ui";
import { today, dateLabel, parseDisplayDate } from "../lib/money";
import {
  exportRows,
  expenseWorkbook,
  exportFilename,
} from "../lib/expenseExport";
import { downloadFile } from "../lib/downloadFile";
import { t, getLanguage, errorText } from "../lib/i18n";
import type { Snapshot } from "../lib/types";
export function ExportExpenses({ snapshot }: { snapshot: Snapshot }) {
  const [start, setStart] = useState(dateLabel(today())),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <>
      <Field
        label={t("Start date (DD/MM/YYYY)")}
        value={start}
        onChangeText={setStart}
      />
      <Button
        title={t("Export expenses")}
        disabled={busy}
        onPress={() => {
          setError("");
          try {
            const isoStart = parseDisplayDate(start);
            if (!exportRows(snapshot, isoStart).length)
              throw new Error(t("No expenses match the selected start date."));
            setBusy(true);
            void downloadFile(
              exportFilename(snapshot.group.name, isoStart),
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              () => expenseWorkbook(snapshot, isoStart, getLanguage()),
            )
              .catch((e) => setError(errorText(e)))
              .finally(() => setBusy(false));
          } catch (e) {
            setError(errorText(e));
          }
        }}
      />
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}
