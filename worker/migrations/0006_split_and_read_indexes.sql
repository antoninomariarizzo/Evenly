-- NULL explicitly denotes legacy records whose original split method is unknown.
ALTER TABLE expenses ADD COLUMN split_method TEXT CHECK(split_method IN ('equal','custom') OR split_method IS NULL);
CREATE INDEX expenses_group_payer_amount ON expenses(group_id,payer_id,currency,amount);
CREATE INDEX shares_group_user_expense_amount ON expense_shares(group_id,user_id,expense_id,amount);
CREATE INDEX repayments_group_sender_amount ON repayments(group_id,sender_id,currency,amount);
CREATE INDEX repayments_group_recipient_amount ON repayments(group_id,recipient_id,currency,amount);
CREATE INDEX shares_expense_detail ON expense_shares(expense_id,group_id,user_id,amount);
