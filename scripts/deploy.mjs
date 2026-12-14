import { readFileSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
export function deploymentPlan(config, environment, variables) {
  if (!["development", "production"].includes(environment))
    throw new Error("Choose development or production explicitly");
  const dev = config.d1_databases?.[0],
    prod = config.env?.production?.d1_databases?.[0];
  if (
    !dev ||
    !prod ||
    dev.database_id === prod.database_id ||
    dev.database_name === prod.database_name
  )
    throw new Error("Development and production must use distinct databases");
  const target = environment === "production" ? config.env.production : config,
    binding = target.d1_databases[0];
  if (
    !/^[0-9a-f-]{36}$/i.test(binding.database_id) ||
    binding.database_id.startsWith("00000000") ||
    target.vars.FIREBASE_PROJECT_ID.includes("REPLACE")
  )
    throw new Error(
      "Configure real database IDs and Firebase projects before remote deployment",
    );
  if (
    config.vars.FIREBASE_PROJECT_ID ===
    config.env.production.vars.FIREBASE_PROJECT_ID
  )
    throw new Error(
      "Use separate Firebase projects for development and production",
    );
  if (
    variables.EXPO_PUBLIC_FIREBASE_PROJECT_ID !==
      target.vars.FIREBASE_PROJECT_ID ||
    !variables.EXPO_PUBLIC_FIREBASE_API_KEY ||
    !variables.EXPO_PUBLIC_API_URL ||
    !variables.EXPO_PUBLIC_WEB_URL
  )
    throw new Error(
      "Build variables must explicitly match the target environment",
    );
  const args = environment === "production" ? ["--env", "production"] : [];
  return {
    binding,
    args,
    build: ["expo", "export", "--platform", "web"],
    migrate: [
      "wrangler",
      "d1",
      "migrations",
      "apply",
      binding.database_name,
      "--remote",
      ...args,
    ],
    deploy: ["wrangler", "deploy", ...args],
  };
}
export function run(args) {
  const result = spawnSync("npx", args, { stdio: "inherit", env: process.env });
  if (result.status !== 0)
    throw new Error("Command failed: " + args.slice(0, 4).join(" "));
}
export function exportServer(binding, args, reason) {
  const directory =
    "backups/" + new Date().toISOString().replaceAll(":", "-") + "-" + reason;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = directory + "/database.sql";
  run([
    "wrangler",
    "d1",
    "export",
    binding.database_name,
    "--remote",
    "--output",
    file,
    ...args,
  ]);
  const content = readFileSync(file);
  if (!content.length)
    throw new Error("Empty server export; refusing mutation");
  chmodSync(file, 0o600);
  writeFileSync(
    directory + "/manifest.json",
    JSON.stringify(
      {
        database_id: binding.database_id,
        database_name: binding.database_name,
        sha256: createHash("sha256").update(content).digest("hex"),
        bytes: content.length,
        created_at: new Date().toISOString(),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  return directory;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const plan = deploymentPlan(
    JSON.parse(readFileSync("wrangler.json", "utf8")),
    process.argv[2],
    process.env,
  );
  run(plan.build);
  const shell = spawnSync(process.execPath, ["scripts/offline-shell.mjs"], {
    stdio: "inherit",
  });
  if (shell.status !== 0) throw new Error("Offline shell build failed");
  exportServer(plan.binding, plan.args, "before-migration");
  run(plan.migrate);
  run(plan.deploy);
}
