import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export function buildLaunchdPlist(projectRoot: string): string {
  const logDir = join(homedir(), "Library", "Logs", "TokenScope");
  const npxPath = process.execPath;
  const tsxCli = resolve(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const daemonScript = resolve(projectRoot, "scripts", "daemon.ts");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.tokenscope.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>${npxPath}</string>
    <string>${tsxCli}</string>
    <string>${daemonScript}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${projectRoot}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${join(logDir, "daemon.out.log")}</string>
  <key>StandardErrorPath</key>
  <string>${join(logDir, "daemon.err.log")}</string>
</dict>
</plist>
`;
}

async function main() {
  const install = process.argv.includes("--install");
  const root = process.cwd();
  const plist = buildLaunchdPlist(root);

  if (!install) {
    console.log(plist);
    console.log("# Run with --install to write ~/Library/LaunchAgents/com.tokenscope.daemon.plist");
    return;
  }

  const target = join(
    homedir(),
    "Library",
    "LaunchAgents",
    "com.tokenscope.daemon.plist",
  );
  await mkdir(dirname(target), { recursive: true });
  await mkdir(join(homedir(), "Library", "Logs", "TokenScope"), {
    recursive: true,
  });
  await writeFile(target, plist, { mode: 0o644 });
  console.log(`Installed LaunchAgent plist at ${target}`);
  console.log(`Load it with: launchctl load -w ${target}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
