import { startGrokBotPkceLogin } from "../src/lib/auth/grok-bot-oauth";

function parseArgs(argv: string[]): { label?: string } {
  let label: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--label" && argv[i + 1]) {
      label = argv[i + 1];
      i += 1;
    }
  }
  return { label };
}

async function main() {
  const { label } = parseArgs(process.argv.slice(2));
  console.log("Starting Grok Bot / Cursor PKCE browser sign-in...");
  const account = await startGrokBotPkceLogin({
    label,
    onAuthUrl: (url) => {
      console.log(`If your browser did not open automatically, visit:\n${url}\n`);
    },
  });
  console.log(
    `Connected Grok Bot account: ${account.email ?? account.label} (id: ${account.id})`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
