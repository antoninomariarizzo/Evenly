// Local static server for browser smoke tests; never a production backend.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const root = resolve(".artifacts/ui-web");
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};
const fixtures = new Map();
createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (body, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const body = async () => {
    let text = "";
    for await (const chunk of req) text += chunk;
    return JSON.parse(text || "{}");
  };
  if (url.pathname.startsWith("/__test/")) {
    const key = url.pathname.slice("/__test/".length);
    if (req.method === "POST") {
      fixtures.set(key, {
        ...(await body()),
        requests: [],
        paths: [],
        seen: new Set(),
      });
      json({ ok: true });
    } else {
      const f = fixtures.get(key);
      json(
        f
          ? {
              requests: f.requests,
              paths: f.paths,
              snapshot: f.snapshot,
              snapshots: f.snapshots,
            }
          : {},
        f ? 200 : 404,
      );
    }
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    const key = /(?:^|; )fixture=([^;]+)/.exec(req.headers.cookie || "")?.[1],
      f = fixtures.get(key);
    if (!f) {
      json({ error: "No test fixture" }, 404);
      return;
    }
    f.paths.push(url.pathname);
    const states = f.snapshots || [f.snapshot];
    let s = states.find((s) => url.pathname.includes(s.group.id)) || states[0];
    if (url.pathname === "/api/me")
      json({ id: s.self_id, display_name: "Alice" });
    else if (url.pathname === "/api/groups")
      json(
        states.map((s) => ({
          ...s.group,
          member_count: s.members.filter((m) => m.active).length,
          instance_id: s.instance_id,
          balances: [{ currency: s.group.currency, amount: "1500" }],
        })),
      );
    else if (url.pathname.endsWith("/revision"))
      json({ revision: s.group.revision, instance_id: s.instance_id });
    else if (url.pathname.startsWith("/api/groups/")) json(s);
    else if (url.pathname === "/api/mutate") {
      const w = await body();
      f.requests.push(w.requestId);
      if (!f.seen.has(w.requestId)) {
        const p = w.payload;
        s = states.find((s) => s.group.id === p.group_id);
        if (!s) {
          json({ error: "Space not found" }, 404);
          return;
        }
        const old = s.expenses.find((e) => e.id === p.id);
        if (p.id && (!old || old.version !== p.version)) {
          json({ error: "Expense changed. Reopen its latest version." }, 409);
          return;
        }
        if (p.id) s.expenses = s.expenses.filter((e) => e.id !== p.id);
        if (w.action !== "expense_delete")
          s.expenses.push({
            id: p.id || w.requestId,
            split_method: p.split_method === null ? null : p.split,
            auto_participant_id: p.auto_participant_id || null,
            group_id: s.group.id,
            created_by: s.self_id,
            payer_id: p.payer_id,
            description: p.description,
            amount: Number(p.amount),
            currency: p.currency,
            date: p.date,
            version: old ? old.version + 1 : 1,
            created_at: new Date().toISOString(),
            shares: p.shares,
          });
        s.counts.expenses = s.expenses.length;
        s.counts.shares = s.expenses.reduce((n, e) => n + e.shares.length, 0);
        s.group.revision++;
        f.seen.add(w.requestId);
      }
      if (f.failOnce) {
        f.failOnce = false;
        res.destroy();
        return;
      }
      json({ id: w.requestId });
    } else json({ error: "Unknown fixture endpoint" }, 404);
    return;
  }

  try {
    let path = resolve(
      root,
      `.${new URL(req.url, "http://localhost").pathname}`,
    );
    if (path !== root && !path.startsWith(root + sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      if (!(await stat(path)).isFile()) path = resolve(root, "index.html");
    } catch {
      path = resolve(root, "index.html");
    }
    const bytes = await readFile(path);
    res.writeHead(200, {
      "Content-Type": types[extname(path)] || "application/octet-stream",
    });
    res.end(bytes);
  } catch {
    res.writeHead(500);
    res.end("Unable to read test build");
  }
}).listen(8081, "127.0.0.1");
