import { startAntigravityPkceLogin } from "../src/lib/auth/antigravity-oauth";

function parseArgs(argv: string[]): { label?: string; loginHint?: string } {
  let label: string | undefined;
  let loginHint: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--label" && argv[i + 1]) {
      label = argv[i + 1];
      i += 1;
    } else if (arg === "--hint" && argv[i + 1]) {
      loginHint = argv[i + 1];
      i += 1;
    }
  }

  return { label, loginHint };
}

async function main() {
  const { label, loginHint } = parseArgs(process.argv.slice(2));
  console.log("Starting Antigravity Google OAuth 2.0 + PKCE sign-in...");
  const account = await startAntigravityPkceLogin({
    label,
    loginHint,
    onAuthUrl: (url) => {
      console.log(`If your browser did not open automatically, visit:\n${url}\n`);
    },
  });
  console.log(
    `Connected Antigravity account: ${account.email ?? account.label} (id: ${account.id})`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
