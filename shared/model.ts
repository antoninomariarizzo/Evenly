import type { Currency, Share } from "../src/lib/money";
export type Profile = { id: string; display_name: string };
export type Participant = Profile & {
  active: boolean;
  role: "owner" | "member";
};
export type SpaceIcon = "house" | "plane" | "mountain" | "party" | "people";
export type Group = {
  icon?: SpaceIcon;
  deleted_at?: string | null;
  id: string;
  name: string;
  currency: Currency;
  owner_id: string;
  revision: number;
  created_at: string;
};
export type GroupSummary = Group & {
  member_count?: number;
  instance_id?: string;
  position?: number;
  balances: { currency: Currency; amount: string }[];
};
export type Expense = {
  split_method?: "equal" | "custom" | null;
  auto_participant_id?: string | null;
  id: string;
  group_id: string;
  created_by: string;
  payer_id: string;
  description: string;
  category?: string;
  amount: number;
  currency: Currency;
  date: string;
  version: number;
  created_at: string;
  shares: Share[];
};
export type ConversionAdjustment = {
  conversion_id: string;
  conversion_rate: string;
  conversion_from: Currency;
  id: string;
  group_id: string;
  created_by: string;
  sender_id: string;
  recipient_id: string;
  amount: number;
  currency: Currency;
  date: string;
  version: number;
  created_at: string;
};
export type Snapshot = {
  group: Group;
  members: Participant[];
  expenses: Expense[];
  conversions: ConversionAdjustment[];
  instance_id: string;
  self_id: string;
  complete: true;
  counts: {
    members: number;
    expenses: number;
    shares: number;
    conversions: number;
  };
};
export type Backup = {
  format: "evenly-backup";
  version: 3;
  synchronized_at: string;
  instance_id: string;
  server_revision: number;
  group: Group;
  members: Participant[];
  expenses: Expense[];
  conversions: ConversionAdjustment[];
  checksum: string;
};
export type Invitation = {
  id: string;
  token: string;
  expires_at: string;
  revoked: boolean;
};
export type Write = {
  requestId: string;
  action: string;
  payload: Record<string, unknown>;
};
