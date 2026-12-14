import { dateLabel, money } from "../lib/money";
import React, { useState } from "react";
import { Button, Card, Label, Notice } from "../components/ui";
import { t, errorText } from "../lib/i18n";
import type { PendingExpense } from "../lib/outbox";
export function PendingExpenses({
  queue,
  online,
  remove,
}: {
  queue: PendingExpense[];
  online: boolean;
  remove: (id: string) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(""),
    [error, setError] = useState("");
  return (
    <>
      {queue.map((q) => (
        <Card key={q.write.requestId}>
          <Label>{q.expense.description}</Label>
          <Label>
            {q.write.action === "expense_delete"
              ? t("Pending deletion")
              : q.write.payload.id
                ? t("Pending edit")
                : t("Pending addition")}{" "}
            · {money(BigInt(q.expense.amount), q.expense.currency)}
          </Label>
          {q.conflict && (
            <Notice error>
              {t(
                "Conflict: the server rejected this change. Your local version is retained. Discard it to use the server version, then reopen the expense to make a reviewed edit.",
              )}
            </Notice>
          )}
          <Label>
            {dateLabel(q.expense.date)} · {q.expense.currency}
          </Label>
          {(online || q.conflict) && q.error && (
            <Notice error>{errorText(new Error(q.error))}</Notice>
          )}
          {confirm === q.write.requestId ? (
            <>
              <Notice error>
                {t(
                  "Discard this pending change and later changes to the same expense? The server version will be used. A request already received by the server cannot be undone here.",
                )}
              </Notice>
              <Button
                title={t("Confirm removal")}
                danger
                onPress={() =>
                  void remove(q.write.requestId)
                    .then(() => setConfirm(""))
                    .catch((e) => setError(errorText(e)))
                }
              />
              <Button
                title={t("Cancel")}
                secondary
                onPress={() => setConfirm("")}
              />
            </>
          ) : (
            <Button
              title={t("Remove device copy")}
              secondary
              onPress={() => setConfirm(q.write.requestId)}
            />
          )}
        </Card>
      ))}
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}
