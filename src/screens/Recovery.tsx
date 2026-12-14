import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { Pressable, View } from "react-native";
import { timestampLabel } from "../lib/money";
import { t, getLanguage, errorText } from "../lib/i18n";
import React, { useRef, useState } from "react";
import {
  Button,
  Card,
  Choice,
  Label,
  Notice,
  Row,
  colors,
} from "../components/ui";
import type { Backup, Group, Snapshot } from "../lib/types";
import { exportBackup, pickBackup } from "../lib/backupFiles";
import { readSnapshot } from "../../shared/validation";
import { makeBackup, validateBackup } from "../../shared/backup";
import { digest } from "../lib/useData";
import { api } from "../lib/api";
type Preview = {
  backup_time: string;
  backup_revision: number;
  current_revision: number;
  older: boolean;
  confirmation: string;
  group_id: string;
  expenses: { added: number; removed: number; changed: number };
  conversions: { added: number; removed: number; changed: number };
};
export function Recovery({
  groups,
  snapshot,
  save,
  disabled,
  pendingSpaces = [],
  onDone,
}: {
  groups: Group[];
  snapshot: Snapshot | null;
  disabled: boolean;
  pendingSpaces?: string[];
  save: (action: string, payload: Record<string, unknown>) => Promise<unknown>;
  onDone: () => void;
}) {
  const [chosenId, setChosenId] = useState(
    snapshot?.group.id || (groups.length === 1 ? groups[0].id : ""),
  );
  const [selected, setSelected] = useState<Backup | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const space = groups.find((g) => g.id === chosenId);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {!snapshot && groups.length > 1 && (
        <>
          <Label>{t("Backup space")}</Label>
          <Row>
            {groups.map((g) => (
              <Choice
                key={g.id}
                label={g.name}
                selected={g.id === chosenId}
                onPress={() => {
                  if (!busy) {
                    setChosenId(g.id);
                    setSelected(null);
                    setPreview(null);
                  }
                }}
              />
            ))}
          </Row>
        </>
      )}
      {pendingSpaces.includes(chosenId) && (
        <Notice>
          {t(
            "Synchronize pending expenses before exporting or recovering this backup.",
          )}
        </Notice>
      )}
      <Label style={{ fontWeight: "700", fontSize: 20 }}>{t("Backup")}</Label>
      <View
        style={{
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 16,
          backgroundColor: "white",
          overflow: "hidden",
        }}
      >
        <BackupAction
          title={t("Export backup")}
          icon="export-variant"
          disabled={
            busy || disabled || !space || pendingSpaces.includes(chosenId)
          }
          onPress={() =>
            void run(() =>
              exportBackup(
                `evenly-${chosenId}-${new Date().toISOString().slice(0, 10)}.json`,
                async () => {
                  const latest = readSnapshot(
                    await api<unknown>("/groups/" + chosenId),
                  );
                  const backup = await makeBackup(latest, digest);
                  return JSON.stringify(backup, null, 2);
                },
              ),
            )
          }
        />
        <BackupAction
          title={t("Restore backup")}
          icon="history"
          disabled={
            busy || disabled || !space || pendingSpaces.includes(chosenId)
          }
          onPress={() =>
            void run(async () => {
              setSelected(null);
              setPreview(null);
              const text = await pickBackup();
              if (text === null) return;
              const backup = await validateBackup(JSON.parse(text), digest);
              if (backup.group.id !== chosenId)
                throw new Error(
                  t(
                    "This file belongs to {name}. Select that space before recovering it.",
                    { name: backup.group.name },
                  ),
                );
              const next = await api<Preview>("/restore/preview", { backup });
              setSelected(backup);
              setPreview(next);
            })
          }
        />
      </View>
      {!space && (
        <Label muted>
          {t("Select or open a space to export or recover its backup.")}
        </Label>
      )}
      {preview && selected && (
        <Card style={{ padding: 16 }}>
          <Label style={{ fontWeight: "600" }}>
            {t("Recover")} {selected.group.name}?
          </Label>
          <Label>
            {t("Backup from")}{" "}
            {timestampLabel(preview.backup_time, getLanguage())}
          </Label>
          <Label>
            {t("Expenses:")} {preview.expenses.added}
            {t("added,")}
            {preview.expenses.removed} {t("removed,")}
            {preview.expenses.changed}
            {t("changed.")}
          </Label>
          <Label>
            {t("Currency adjustments:")} {preview.conversions.added}
            {t("added,")} {preview.conversions.removed}
            {t("removed,")}
            {preview.conversions.changed} {t("changed.")}
          </Label>
          <Notice error>
            {preview.older
              ? t("This backup is older than the current history. ")
              : ""}
            {t(
              "Recovering this backup overwrites this space’s expenses and currency adjustments. Current history is preserved first. Members and access rights remain unchanged.",
            )}
          </Notice>
          <Button
            title={t("Confirm overwrite")}
            danger
            disabled={busy || disabled}
            onPress={() =>
              void run(async () => {
                await save("restore", {
                  group_id: chosenId,
                  backup: selected,
                  expected_revision: preview.current_revision,
                  confirmation: preview.confirmation,
                  confirm: true,
                });
                setSelected(null);
                setPreview(null);
                onDone();
              })
            }
          />
          <Button
            title={t("Cancel recovery")}
            secondary
            disabled={busy}
            onPress={() => {
              setSelected(null);
              setPreview(null);
            }}
          />
        </Card>
      )}
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}

function BackupAction({
  title,
  icon,
  disabled,
  onPress,
}: {
  title: string;
  icon: "export-variant" | "history";
  disabled: boolean;
  onPress: () => void;
}) {
  const actionColor = icon === "export-variant" ? colors.green : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 54,
        paddingHorizontal: 16,
        borderBottomWidth: icon === "export-variant" ? 1 : 0,
        borderBottomColor: colors.line,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <MaterialCommunityIcons name={icon} size={25} color={actionColor} />
      <Label style={{ flex: 1, color: actionColor }}>{title}</Label>
      <MaterialCommunityIcons
        name="chevron-right"
        size={22}
        color={actionColor}
      />
    </Pressable>
  );
}
