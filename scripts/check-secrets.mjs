// Pre-commit guard: refuses a commit that stages a .env file, a key-shaped string, or any value from the local .env.
// Installed by `npm run hooks`. Bypass is possible with --no-verify; don't.
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const staged = execSync("git diff --cached --name-only --diff-filter=ACM").toString().split("\n").filter(Boolean);
const problems = [];

for (const f of staged) if (/(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith(".example")) problems.push(`${f}: env files must never be committed`);

// maxBuffer: big data commits (the official dataset is a ~1 MB diff) overflowed the 1 MB default and crashed the hook.
const added = execSync("git diff --cached -U0 --no-color", { maxBuffer: 512 * 1024 * 1024 }).toString().split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
const PATTERNS = {
  "Google API key": /AIza[0-9A-Za-z_-]{35}/,
  "Gemini key": /\bAQ\.[A-Za-z0-9_-]{20,}/,
  "Postgres URL with password": /postgres(ql)?:\/\/[^:\s/]+:[^@\s]+@/,
  "private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "GitHub token": /\bgh[pousr]_[A-Za-z0-9]{36,}/,
};
for (const [name, re] of Object.entries(PATTERNS)) if (added.some((l) => re.test(l))) problems.push(`staged changes contain a ${name}`);

// Exact values from the local .env (catches secrets of any shape).
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    const [k, v] = [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    if (i > 0 && v.length >= 8 && added.some((l) => l.includes(v))) problems.push(`staged changes contain the value of ${k} from .env`);
  }
}

if (problems.length) {
  console.error("\n✖ Commit blocked by scripts/check-secrets.mjs:\n  - " + problems.join("\n  - ") + "\n");
  process.exit(1);
}
