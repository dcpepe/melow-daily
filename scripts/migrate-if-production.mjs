/**
 * Runs `prisma migrate deploy` and the seed only for production deploys.
 *
 * Preview deploys (one per PR branch) share the production database through
 * the Vercel/Supabase connection, so letting them migrate would change the
 * live schema before a PR is merged. Previews skip this step and run against
 * the schema already on main.
 */
import { execSync } from "node:child_process";

const env = process.env.VERCEL_ENV;
if (env && env !== "production") {
  console.log(`[migrate] VERCEL_ENV=${env}: skipping migrations and seed (production only)`);
  process.exit(0);
}

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
console.log(`[migrate] ${env ? "VERCEL_ENV=production" : "local build"}: applying migrations and seed`);
run("npx prisma migrate deploy");
run("npx prisma db seed");
