import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const nextEnvFiles = [".env", ".env.local", ...["test", "development", "production"].flatMap(
  mode => [`.env.${mode}`, `.env.${mode}.local`],
)];

if (nextEnvFiles.some(file => existsSync(new URL(`../${file}`, import.meta.url)))) {
  throw new Error("Build the Worker in a clean checkout without Next.js .env files. OpenNext embeds them in its bundle.");
}
for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
  if (!process.env[name]) throw new Error(`Set ${name} before building for Cloudflare.`);
}

function run(module, args = [], extraEnv = {}, nodeArgs = []) {
  const entry = fileURLToPath(new URL(`../node_modules/${module}`, import.meta.url));
  const result = spawnSync(process.execPath, [...nodeArgs, entry, ...args], {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${module} failed with status ${result.status ?? result.signal}.`);
}

run("prisma/build/index.js", ["generate"], { PRISMA_CLIENT_ENGINE_TYPE: "client" });
try {
  const nodeArgs = process.platform === "win32"
    ? ["--require", fileURLToPath(new URL("./opennext-windows.cjs", import.meta.url))]
    : [];
  run("@opennextjs/cloudflare/dist/cli/index.js", ["build"], { SDD_CLOUDFLARE_BUILD: "1" }, nodeArgs);
} finally {
  // Keep npm scripts and Next's normal Node.js entry points on the regular Prisma client.
  run("prisma/build/index.js", ["generate"], { PRISMA_CLIENT_ENGINE_TYPE: "library" });
}
