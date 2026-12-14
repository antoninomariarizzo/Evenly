import { SpaceOrder } from "../components/SpaceOrder";
import { PendingExpenses } from "./PendingExpenses";
import { ExportExpenses } from "./ExportExpenses";
import {
  t,
  useLanguage,
  setLanguage,
  getLanguage,
  errorText,
} from "../lib/i18n";
import { SpaceSettings, ConvertBalances } from "./SpaceActions";
import { SpaceGlyph } from "../components/SpaceGlyph";
import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  ActivityIndicator,
  Pressable,
  Share,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { signOut } from "firebase/auth";
import { auth } from "../lib/auth";
import { Recovery } from "./Recovery";
import { ExpenseRow, IconButton } from "../components/CompactLedger";
import { RefreshScroll } from "../components/RefreshScroll";
import {
  Avatar,
  Button,
  Card,
  Choice,
  colors,
  Field,
  Label,
  Notice,
  Row,
  Sheet,
  Title,
} from "../components/ui";
import { currencyLedgers, dateLabel, money } from "../lib/money";
import { api, webOrigin } from "../lib/api";
import { useData } from "../lib/useData";
import type { Expense, Invitation, ConversionAdjustment } from "../lib/types";
import { CreateGroup, ExpenseForm, ProfileForm } from "./Forms";
type ModalState = {
  kind:
    | "group"
    | "space-settings"
    | "convert"
    | "export"
    | "pending"
    | "profile"
    | "invite"
    | "expense"
    | "delete"
    | "logout"
    | "member"
    | "details";
  participant?: string;
  expense?: Expense;
  conversion?: ConversionAdjustment;
} | null;
export function Workspace({
  session,
  invite,
  routeGroup,
}: {
  session: { user: { id: string; email: string } };
  invite: string | null;
  routeGroup: string | null;
}) {
  const language = useLanguage();
  const route = useLocalSearchParams<{
    local?: string;
    sheet?: string;
    tab?: "activity" | "balances" | "members";
  }>();
  const groupId = routeGroup;
  const setGroupId = (id: string | null) =>
    router.setParams({
      group: id || undefined,
      tab: undefined,
      local: undefined,
    });
  const onInviteDone = () => router.setParams({ invite: undefined });
  const [editingOrder, setEditingOrder] = useState(false);
  const [modal, setModalState] = useState<ModalState>(null),
    [message, setMessage] = useState(""),
    [invitations, setInvitations] = useState<Invitation[]>([]),
    [link, setLink] = useState(""),
    [revokeId, setRevokeId] = useState<string | null>(null);
  const tab = route.tab === "members" ? "balances" : route.tab || "activity";
  const setTab = (tab: "activity" | "balances" | "members") =>
    router.setParams({ tab });
  const setModal = (m: ModalState) => {
    setModalState(m);
    router.setParams({ sheet: m?.kind });
  };
  useEffect(() => {
    if (typeof window === "undefined") return;
    const close = () => setModalState(null);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);
  const data = useData(session.user.id, groupId, route.local === "1");
  const wide = useWindowDimensions().width >= 768;
  const snapshot = data.snapshot;
  const current = groupId
    ? data.groups.find((g) => g.id === groupId)
    : undefined;
  const selfId = snapshot?.self_id || "";
  const disabled =
    data.busy || !data.online || !data.ready || !!data.pending || data.readOnly;
  const expenseDisabled = data.busy || !data.ready || data.readOnly;
  const multipleMembers =
    (snapshot?.members.filter((m) => m.active).length || 0) > 1;
  const name = useCallback(
    (id: string) =>
      (snapshot?.members.find((m) => m.id === id)?.display_name ||
        t("Member")) +
      (snapshot?.members.find((m) => m.id === id)?.active === false
        ? t(" (inactive)")
        : ""),
    [snapshot?.members],
  );
  const ledgers = useMemo(
    () =>
      snapshot
        ? currencyLedgers(
            snapshot.members.map((m) => m.id),
            snapshot.expenses,
            snapshot.conversions,
            snapshot.group.currency,
          )
        : [],
    [snapshot],
  );
  async function save(action: string, payload: Record<string, unknown>) {
    const result = await data.commit(action, payload);
    if (action === "group_create" || action === "invite_accept") {
      setGroupId(result.id);
      setTab("activity");
    }
    return result;
  }
  async function run(task: () => Promise<unknown>) {
    setMessage("");
    try {
      await task();
    } catch (e) {
      setMessage(errorText(e));
    }
  }
  async function loadInvites() {
    if (!groupId) return;
    setInvitations(
      await api<Invitation[]>("/groups/" + groupId + "/invitations"),
    );
  }
  useEffect(() => {
    // Fetch invitations when the route opens the owner sheet.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (modal?.kind === "invite") void run(loadInvites);
  }, [modal?.kind, groupId]);
  const select = (id: string | null) => {
    setGroupId(id);
    setTab("activity");
    setMessage("");
  };
  const activity = useMemo(
    () =>
      snapshot
        ? [
            ...snapshot.expenses.map((e) => ({
              kind: "expense" as const,
              value: e,
            })),
            ...snapshot.conversions.map((r) => ({
              kind: "conversion" as const,
              value: r,
            })),
          ].sort(
            (a, b) =>
              b.value.date.localeCompare(a.value.date) ||
              b.value.created_at.localeCompare(a.value.created_at),
          )
        : [],
    [snapshot],
  );
  const [scrollY, setScrollY] = useState(0),
    [ledgerY, setLedgerY] = useState(0);
  const viewport = useWindowDimensions().height;
  const first = Math.max(0, Math.floor((scrollY - ledgerY) / 76) - 8);
  const last = Math.min(activity.length, first + Math.ceil(viewport / 76) + 16);
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <View
        style={{ width: "100%", maxWidth: 920, alignSelf: "center", flex: 1 }}
      >
        <View
          style={{
            paddingHorizontal: 18,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
            backgroundColor: colors.paper,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
          }}
        >
          {groupId ? (
            <>
              <IconButton
                label={t("Back to spaces")}
                icon="←"
                onPress={() => select(null)}
              />
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={{
                  flex: 1,
                  fontSize: 20,
                  fontWeight: "700",
                  color: colors.ink,
                }}
              >
                {snapshot?.group.name || current?.name || t("Space")}
              </Text>
            </>
          ) : (
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                fontSize: 25,
                fontWeight: "700",
                color: colors.green,
              }}
            >
              {t("Spaces")}
            </Text>
          )}
          {!groupId && (
            <IconButton
              label={t("Create a space")}
              icon="＋"
              disabled={disabled}
              onPress={() => setModal({ kind: "group" })}
            />
          )}
          {
            <IconButton
              label={t("Refresh")}
              icon="↻"
              onPress={() => void data.refresh()}
            />
          }
          {snapshot && (
            <IconButton
              label={t("Export expenses")}
              icon="export"
              onPress={() => setModal({ kind: "export" })}
            />
          )}
          <IconButton
            label={groupId ? t("Space settings") : t("Settings")}
            icon="⚙"
            onPress={() =>
              setModal({ kind: groupId ? "space-settings" : "profile" })
            }
          />
        </View>
        {groupId && snapshot && (
          <Row
            style={{
              justifyContent: "space-between",
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          >
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Choice
                label={t("Expenses")}
                selected={tab === "activity"}
                onPress={() => setTab("activity")}
              />
              <Choice
                label={t("Members")}
                selected={tab === "balances"}
                onPress={() => setTab("balances")}
              />
            </View>
            {multipleMembers && (
              <IconButton
                label={t("Convert balances")}
                icon="⇄"
                disabled={
                  disabled ||
                  !snapshot.members.some((m) => m.id === selfId && m.active)
                }
                onPress={() => setModal({ kind: "convert" })}
              />
            )}
          </Row>
        )}
        <RefreshScroll
          mobile={!wide && !editingOrder}
          onRefresh={data.refresh}
          scrollEventThrottle={80}
          onScroll={(e) => {
            const y = Math.floor(e.nativeEvent.contentOffset.y / 76) * 76;
            setScrollY(y);
          }}
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: wide ? 24 : 12,
            paddingBottom: 110,
            gap: 16,
          }}
        >
          {!data.online && <Notice error>{t("You’re offline!")}</Notice>}
          {data.online && !!data.error && (
            <Notice error>
              {errorText(new Error(data.error))}{" "}
              <Text
                onPress={() => void data.refresh()}
                accessibilityRole="button"
                style={{ textDecorationLine: "underline" }}
              >
                {t("Try again")}
              </Text>
            </Notice>
          )}
          {data.readOnly && (
            <Notice>
              {t(
                "Read-only history. A successful server refresh is required before changes.",
              )}
            </Notice>
          )}
          {!!data.queue.length && (
            <Card>
              <Label>
                {t("Pending expenses: {count}", { count: data.queue.length })}
              </Label>
              <Button
                title={t("Review pending expenses")}
                secondary
                onPress={() => setModal({ kind: "pending" })}
              />
            </Card>
          )}
          {!!data.backupWarning && (
            <Notice>{errorText(new Error(data.backupWarning))}</Notice>
          )}
          {data.syncing && <Label muted>{t("Synchronizing…")}</Label>}
          {!!message && <Notice error>{message}</Notice>}
          {data.pending && !data.busy && (
            <Card>
              <Title small>{t("Check your last submission")}</Title>
              <Label>
                {t(
                  "The connection ended before we could confirm the result. Retry safely with the same request ID before making another change.",
                )}
              </Label>
              <Button
                title={t("Check and retry submission")}
                disabled={!data.online}
                onPress={() =>
                  void run(async () => {
                    const action = data.pending?.action;
                    const result = await data.retry();
                    setModal(null);
                    if (
                      result &&
                      (action === "group_create" || action === "invite_accept")
                    )
                      setGroupId(result.id);
                    if (result && action === "invite_accept") onInviteDone();
                  })
                }
              />
            </Card>
          )}
          {invite && (
            <Card style={{ backgroundColor: "#EAF1D8" }}>
              <Title small>{t("You’ve been invited.")}</Title>
              <Label>
                {t("Join the space to see its members and shared expenses.")}
              </Label>
              <Row>
                <Button
                  title={t("Accept invitation")}
                  disabled={disabled}
                  onPress={() =>
                    void run(async () => {
                      await save("invite_accept", { token: invite });
                      onInviteDone();
                    })
                  }
                />
                <Button
                  title={t("Dismiss invitation")}
                  secondary
                  onPress={onInviteDone}
                />
              </Row>
            </Card>
          )}

          {!groupId ? (
            <>
              {data.loading ? (
                <ActivityIndicator
                  accessibilityLabel={t("Loading your spaces")}
                  color={colors.green}
                />
              ) : !data.groups.length ? (
                <Card>
                  <Label>
                    {t(
                      "No spaces yet. Create a space to start sharing expenses.",
                    )}
                  </Label>
                </Card>
              ) : editingOrder ? (
                <SpaceOrder
                  groups={data.groups}
                  save={async (items) => {
                    await save("space_order", { items });
                    setEditingOrder(false);
                  }}
                  onCancel={() => setEditingOrder(false)}
                />
              ) : (
                data.groups.map((g) => (
                  <View key={g.id} style={{ gap: 4 }}>
                    <Pressable
                      key={g.id}
                      accessibilityRole="button"
                      accessibilityLabel={t("Open {name}", { name: g.name })}
                      onPress={() => select(g.id)}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                        backgroundColor: pressed ? colors.soft : "white",
                        padding: 18,
                        borderRadius: 18,
                        borderWidth: 1,
                        borderColor: colors.line,
                      })}
                    >
                      <SpaceGlyph icon={g.icon} />
                      <View style={{ flex: 1, gap: 5 }}>
                        <Text
                          style={{
                            fontSize: 19,
                            fontWeight: "600",
                            color: colors.ink,
                          }}
                        >
                          {g.name}
                        </Text>
                        {g.member_count === 1 ? null : g.balances ===
                          undefined ? (
                          <Label muted>
                            {t("Balance unavailable · Refresh to update")}
                          </Label>
                        ) : g.balances.every((b) => BigInt(b.amount) === 0n) ? (
                          <Label muted>{t("Settled up")}</Label>
                        ) : (
                          g.balances
                            .filter((b) => BigInt(b.amount) !== 0n)
                            .map((b) => {
                              const net = BigInt(b.amount);
                              return (
                                <Text
                                  key={b.currency}
                                  style={{
                                    fontSize: 14,
                                    color: net < 0n ? colors.red : colors.green,
                                  }}
                                >
                                  {net < 0n ? t("You owe") : t("You are owed")}{" "}
                                  {money(net < 0n ? -net : net, b.currency)}
                                </Text>
                              );
                            })
                        )}
                      </View>
                      <Text style={{ fontSize: 22, color: colors.muted }}>
                        ›
                      </Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : !snapshot ? (
            <>
              {data.loading ? (
                <ActivityIndicator
                  accessibilityLabel={t("Loading space details")}
                  color={colors.green}
                />
              ) : (
                <Notice>
                  {data.online
                    ? t(
                        "This space could not be opened. Use the back button to choose a current space.",
                      )
                    : t(
                        "This space is unavailable offline because it has not been downloaded on this device. Connect to download it first.",
                      )}
                </Notice>
              )}
            </>
          ) : (
            <>
              {tab === "activity" ? (
                <View
                  onLayout={(e) => setLedgerY(e.nativeEvent.layout.y)}
                  style={{
                    borderRadius: 16,
                    overflow: "hidden",
                    backgroundColor: "white",
                    borderWidth: 1,
                    borderColor: colors.line,
                  }}
                >
                  {!activity.length ? (
                    <View style={{ padding: 24 }}>
                      <Label muted>
                        {t("No expenses yet. Use + to add the first one.")}
                      </Label>
                    </View>
                  ) : (
                    <View
                      style={{
                        paddingTop: first * 76,
                        paddingBottom: Math.max(0, activity.length - last) * 76,
                      }}
                    >
                      {activity.slice(first, last).map(({ kind, value }) => (
                        <ExpenseRow
                          key={value.id}
                          value={value}
                          showBalance={multipleMembers}
                          pending={data.queue.some(
                            (q) => q.expense.id === value.id,
                          )}
                          selfId={selfId}
                          name={name}
                          onPress={() =>
                            setModal(
                              kind === "expense"
                                ? { kind: "details", expense: value as Expense }
                                : {
                                    kind: "details",
                                    conversion: value as ConversionAdjustment,
                                  },
                            )
                          }
                        />
                      ))}
                    </View>
                  )}
                </View>
              ) : (
                <>
                  <Card style={{ padding: 16 }}>
                    {snapshot.group.owner_id === selfId && (
                      <Button
                        title={t("Invite members")}
                        secondary
                        disabled={disabled}
                        onPress={() => setModal({ kind: "invite" })}
                      />
                    )}
                    {snapshot.members.map((m, i) => (
                      <View
                        key={m.id}
                        style={{
                          gap: 8,
                          paddingVertical: 10,
                          borderBottomWidth:
                            i < snapshot.members.length - 1 ? 1 : 0,
                          borderBottomColor: colors.line,
                        }}
                      >
                        <Row
                          style={{
                            flexWrap: "nowrap",
                            alignItems: "flex-start",
                          }}
                        >
                          <Avatar name={m.display_name} index={i} />
                          <View style={{ flex: 1, gap: 4 }}>
                            <Label style={{ fontWeight: "600" }}>
                              {name(m.id)}
                              {m.id === selfId ? t(" (you)") : ""}
                            </Label>
                            <Label muted style={{ fontSize: 12 }}>
                              {m.id === snapshot.group.owner_id
                                ? t("Space owner")
                                : t("Member")}
                            </Label>
                            {multipleMembers &&
                              ledgers
                                .filter(({ net }) => net[m.id] !== 0n)
                                .map(({ currency, net }) => (
                                  <Text
                                    key={currency}
                                    style={{
                                      fontSize: 14,
                                      color:
                                        net[m.id] < 0n
                                          ? colors.red
                                          : colors.green,
                                    }}
                                  >
                                    {net[m.id] < 0n
                                      ? t("Owes")
                                      : net[m.id] > 0n
                                        ? t("Is owed")
                                        : t("Settled up")}{" "}
                                    ·{" "}
                                    {money(
                                      net[m.id] < 0n ? -net[m.id] : net[m.id],
                                      currency,
                                    )}
                                  </Text>
                                ))}
                          </View>
                        </Row>
                        {snapshot.group.owner_id === selfId &&
                          m.active &&
                          m.id !== selfId && (
                            <Button
                              secondary
                              title={t("Manage {name}", {
                                name: m.display_name,
                              })}
                              disabled={disabled}
                              onPress={() =>
                                setModal({ kind: "member", participant: m.id })
                              }
                            />
                          )}
                      </View>
                    ))}
                  </Card>
                </>
              )}
            </>
          )}
        </RefreshScroll>
        {groupId && snapshot && (
          <View style={{ position: "absolute", right: 20, bottom: 20 }}>
            <IconButton
              primary
              label={t("Add expense")}
              icon="＋"
              disabled={data.busy || !data.ready || data.readOnly}
              onPress={() => setModal({ kind: "expense" })}
            />
          </View>
        )}
      </View>
      {modal && (
        <Sheet
          title={
            {
              group: t("New Space"),
              "space-settings": t("Space settings"),
              convert: t("Convert balances"),
              export: t("Export expenses"),
              pending: t("Review pending expenses"),
              profile: t("Settings"),
              details: modal.conversion
                ? t("Currency conversion")
                : t("Expense details"),
              invite: t("Bring your people"),
              expense: modal.expense ? t("Edit expense") : t("Add an expense"),
              delete: t("Delete this record?"),
              logout: t("Sign out?"),
              member: t("Manage member"),
            }[modal.kind]
          }
          scroll={modal.kind !== "space-settings" && modal.kind !== "expense"}
          onClose={() => setModal(null)}
        >
          {modal.kind === "details" &&
            snapshot &&
            (() => {
              const value = modal.expense || modal.conversion!;
              const canEdit =
                !!modal.expense &&
                !data.queue.some(
                  (q) => q.expense.id === value.id && q.conflict,
                ) &&
                (value.created_by === selfId ||
                  snapshot.group.owner_id === selfId);
              return (
                <>
                  <Title small>
                    {modal.expense?.description || t("Currency conversion")}
                  </Title>
                  <Label>
                    {dateLabel(value.date, getLanguage())} ·{" "}
                    {money(BigInt(value.amount), value.currency)}
                  </Label>
                  {modal.expense ? (
                    <>
                      <Label>
                        {name(modal.expense.payer_id)} {t("paid")}
                      </Label>
                      {!!modal.expense.category && (
                        <Label muted>{modal.expense.category}</Label>
                      )}
                      {modal.expense.shares.map((share) => (
                        <Row
                          key={share.user_id}
                          style={{ justifyContent: "space-between" }}
                        >
                          <Label>{name(share.user_id)}</Label>
                          <Label>
                            {money(BigInt(share.amount), value.currency)}
                          </Label>
                        </Row>
                      ))}
                    </>
                  ) : (
                    <Label>
                      {name(modal.conversion!.sender_id)} →{" "}
                      {name(modal.conversion!.recipient_id)}
                    </Label>
                  )}
                  <Label muted>
                    {t("Recorded by")} {name(value.created_by)}
                  </Label>
                  {canEdit && !!modal.expense && (
                    <Row>
                      <Button
                        secondary
                        title={t("Edit")}
                        disabled={expenseDisabled}
                        onPress={() =>
                          setModal({ kind: "expense", expense: modal.expense })
                        }
                      />
                      <Button
                        danger
                        title={t("Delete")}
                        disabled={expenseDisabled}
                        onPress={() =>
                          setModal({
                            kind: "delete",
                            expense: modal.expense,
                          })
                        }
                      />
                    </Row>
                  )}
                </>
              );
            })()}
          {modal.kind === "member" && snapshot && (
            <>
              <Notice>
                {t(
                  "Removing access keeps all expenses, shares and outstanding balances. Already downloaded recovery copies cannot be recalled. All current invitation links for this space will expire.",
                )}
              </Notice>
              <Button
                danger
                title={t("Confirm removal")}
                disabled={disabled}
                onPress={() =>
                  void run(async () => {
                    await save("member_remove", {
                      group_id: groupId,
                      participant_id: modal.participant,
                      expected_revision: snapshot.group.revision,
                    });
                    setModal(null);
                  })
                }
              />
              <Button
                secondary
                title={t("Transfer ownership to this member")}
                disabled={disabled}
                onPress={() =>
                  void run(async () => {
                    await save("owner_transfer", {
                      group_id: groupId,
                      participant_id: modal.participant,
                      expected_revision: snapshot.group.revision,
                    });
                    setModal(null);
                  })
                }
              />
            </>
          )}
          {modal.kind === "pending" && (
            <PendingExpenses
              queue={data.queue}
              online={data.online}
              remove={data.discardPending}
            />
          )}
          {modal.kind === "export" && snapshot && (
            <ExportExpenses snapshot={snapshot} />
          )}
          {modal.kind === "space-settings" && snapshot && (
            <SpaceSettings
              snapshot={snapshot}
              save={save}
              disabled={disabled}
              pending={data.queue.some((q) => q.expense.group_id === groupId)}
              onDone={() => setModal(null)}
              onDeleted={() => {
                setModal(null);
                setGroupId(null);
              }}
            >
              <Recovery
                groups={data.groups}
                pendingSpaces={data.queue.map((q) => q.expense.group_id)}
                snapshot={snapshot}
                save={save}
                disabled={disabled}
                onDone={() => {
                  setModal(null);
                  void data.refresh();
                }}
              />
            </SpaceSettings>
          )}
          {modal.kind === "convert" && snapshot && (
            <ConvertBalances
              snapshot={snapshot}
              save={save}
              onDone={() => setModal(null)}
            />
          )}
          {modal.kind === "group" && (
            <CreateGroup save={save} onDone={() => setModal(null)} />
          )}
          {modal.kind === "profile" && (
            <>
              <Label>{t("Language")}</Label>
              <Row>
                <Choice
                  label={t("English")}
                  selected={language === "en"}
                  onPress={() => void setLanguage("en")}
                />
                <Choice
                  label={t("Italiano")}
                  selected={language === "it"}
                  onPress={() => void setLanguage("it")}
                />
              </Row>
              <Button
                title={t("Edit order")}
                secondary
                disabled={disabled || data.groups.length < 2}
                onPress={() => {
                  setModal(null);
                  setEditingOrder(true);
                }}
              />
              <ProfileForm
                name={data.profile?.display_name || ""}
                email={session.user.email || ""}
                save={save}
                onDone={() => setModal(null)}
              />
              <Button
                secondary
                title={t("Sign out")}
                onPress={() => setModal({ kind: "logout" })}
              />
            </>
          )}
          {modal.kind === "logout" && (
            <>
              <Label>{t("Your spaces will be here when you come back.")}</Label>
              <Button
                title={t("Sign out of this device")}
                onPress={() =>
                  void run(async () => {
                    await signOut(auth);
                  })
                }
              />
            </>
          )}
          {modal.kind === "expense" && snapshot && (
            <ExpenseForm
              snapshot={snapshot}
              expense={modal.expense}
              userId={selfId}
              save={save}
              onDone={() => setModal(null)}
            />
          )}
          {modal.kind === "delete" && modal.expense && (
            <>
              <Notice error>
                {t(
                  "This permanently removes the record and recalculates everyone’s balance. This cannot be undone.",
                )}
              </Notice>
              <Button
                danger
                title={t("Delete permanently")}
                disabled={expenseDisabled}
                onPress={() =>
                  void run(async () => {
                    const record = modal.expense!;
                    await save("expense_delete", {
                      group_id: groupId,
                      id: record.id,
                      version: record.version,
                    });
                    setModal(null);
                  })
                }
              />
            </>
          )}
          {modal.kind === "invite" && (
            <>
              <Label>
                {t(
                  "Anyone with this link can join after signing in. Links expire after seven days, and you can revoke them sooner.",
                )}
              </Label>
              <Button
                title={t("Create invitation link")}
                disabled={disabled}
                onPress={() =>
                  void run(async () => {
                    const result = await save("invite_create", {
                      group_id: groupId,
                    });
                    setLink(`${webOrigin}/?invite=${result.token}`);
                    await loadInvites();
                  })
                }
              />
              {!!link && (
                <>
                  <Field
                    label={t("Invitation link")}
                    value={link}
                    editable={false}
                    selectTextOnFocus
                  />
                  <Button
                    secondary
                    title={t("Share invitation")}
                    onPress={() =>
                      void run(() => Share.share({ message: link }))
                    }
                  />
                </>
              )}
              {invitations.map((inv) => (
                <Card key={inv.id} style={{ padding: 16 }}>
                  <Label muted>
                    {inv.revoked
                      ? t("Revoked")
                      : new Date(inv.expires_at) < new Date()
                        ? t("Expired")
                        : t("Expires {date}", {
                            date: dateLabel(
                              inv.expires_at.slice(0, 10),
                              getLanguage(),
                            ),
                          })}
                  </Label>
                  {!inv.revoked && new Date(inv.expires_at) > new Date() && (
                    <>
                      <Field
                        label={t("Shareable invitation link")}
                        value={`${webOrigin}/?invite=${inv.token}`}
                        editable={false}
                        selectTextOnFocus
                      />
                      <Button
                        secondary
                        title={t("Revoke link")}
                        disabled={disabled}
                        onPress={() => setRevokeId(inv.id)}
                      />
                    </>
                  )}
                </Card>
              ))}
            </>
          )}
          {revokeId && modal.kind === "invite" && (
            <>
              <Notice error>
                {t(
                  "Revoke this invitation? New members will no longer be able to join with this link.",
                )}
              </Notice>
              <Row>
                <Button
                  danger
                  title={t("Confirm revoke")}
                  disabled={disabled}
                  onPress={() =>
                    void run(async () => {
                      await save("invite_revoke", {
                        group_id: groupId,
                        id: revokeId,
                      });
                      setRevokeId(null);
                      setLink("");
                      await loadInvites();
                    })
                  }
                />
                <Button
                  secondary
                  title={t("Keep invitation")}
                  onPress={() => setRevokeId(null)}
                />
              </Row>
            </>
          )}
          {!!data.backupWarning && (
            <Notice>{errorText(new Error(data.backupWarning))}</Notice>
          )}
          {data.syncing && <Label muted>{t("Synchronizing…")}</Label>}
          {!!message && <Notice error>{message}</Notice>}
        </Sheet>
      )}
    </View>
  );
}
