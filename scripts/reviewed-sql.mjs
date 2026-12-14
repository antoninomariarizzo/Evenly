import { createHash } from "node:crypto";
export function reviewedSql(bytes, digest) {
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Statement file differs from the reviewed digest");
  const statements = JSON.parse(bytes.toString("utf8"));
  const formats = new Map([
    ["INSERT INTO profiles(id,subject,display_name) VALUES(?,?,?)", []],
    [
      "INSERT INTO groups(id,name,currency,owner_id,revision,created_at) VALUES(?,?,?,?,?,?)",
      [4],
    ],
    [
      "INSERT INTO participants(id,group_id,profile_id,display_name) VALUES(?,?,?,?)",
      [],
    ],
    ["INSERT INTO memberships VALUES(?,?,?,?)", [2]],
    [
      "INSERT INTO expenses(id,group_id,created_by,payer_id,description,category,amount,currency,date,version,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [6, 9],
    ],
    ["INSERT INTO expense_shares VALUES(?,?,?,?)", [3]],
    [
      "INSERT INTO repayments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [5, 8],
    ],
  ]);
  for (const { sql, params } of statements) {
    const integerPositions = formats.get(sql);
    if (
      !integerPositions ||
      !Array.isArray(params) ||
      params.length !== sql.match(/\?/g).length ||
      !params.every((value, i) =>
        integerPositions.includes(i)
          ? Number.isSafeInteger(value)
          : typeof value === "string" && !value.includes("\0"),
      )
    )
      throw new Error("Unexpected import statement or bindings");
  }
  const literal = (value) =>
    typeof value === "number"
      ? String(value)
      : value === null
        ? "NULL"
        : "'" + String(value).replaceAll("'", "''") + "'";
  return statements
    .flatMap((s) => {
      // Older reviewed artifacts encode Splitwise settlements as repayment rows.
      if (
        s.sql ===
        "INSERT INTO repayments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)"
      ) {
        if (s.params.length !== 10)
          throw new Error("Invalid repayment bindings");
        const [
          id,
          group,
          creator,
          payer,
          recipient,
          amount,
          currency,
          date,
          version,
          created,
        ] = s.params;
        return [
          {
            sql: "INSERT INTO expenses(id,group_id,created_by,payer_id,description,category,amount,currency,date,version,created_at,split_method) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            params: [
              id,
              group,
              creator,
              payer,
              "Historical repayment",
              "",
              amount,
              currency,
              date,
              version + 1,
              created,
              "custom",
            ],
          },
          {
            sql: "INSERT INTO expense_shares VALUES(?,?,?,?)",
            params: [id, group, recipient, amount],
          },
        ];
      }
      return [s];
    })
    .map((s) => {
      let i = 0;
      const text = s.sql.replaceAll("?", () => literal(s.params[i++]));
      if (i !== s.params.length) throw new Error("Invalid bindings");
      return text + ";";
    })
    .join("\n");
}
