import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { requirePasskeyIfEnabled } from "@/app/api/keys/utils";
import {
  parseGcloudAuthAccounts,
  parseGcloudConfigurations,
  parseGcloudProjects,
} from "@/lib/providers/vertexai";
import { getSettings, updateSettings } from "@/lib/settings/store";

const execFileAsync = promisify(execFile);

async function runGcloudSafe(args: string[], timeout = 8_000): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("gcloud", args, {
      timeout,
      maxBuffer: 512 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

async function listGcloudAccountsMetadata() {
  const [authOut, configsOut] = await Promise.all([
    runGcloudSafe(["auth", "list", "--format=json"]),
    runGcloudSafe(["config", "configurations", "list", "--format=json"]),
  ]);

  const accounts = authOut ? parseGcloudAuthAccounts(authOut) : [];
  const configProjects = configsOut
    ? parseGcloudConfigurations(configsOut)
    : new Map<string, Array<{ id: string; name?: string }>>();

  return Promise.all(
    accounts.map(async (entry) => {
      const [tokenOut, projectsOut] = await Promise.all([
        runGcloudSafe(["auth", "print-access-token", entry.account]),
        runGcloudSafe([
          "projects",
          "list",
          `--account=${entry.account}`,
          "--filter=lifecycleState=ACTIVE",
          "--format=json",
        ]),
      ]);

      const merged = new Map<string, { id: string; name?: string }>();
      if (projectsOut) {
        for (const p of parseGcloudProjects(projectsOut)) {
          merged.set(p.id, p);
        }
      }
      for (const fb of configProjects.get(entry.account) ?? []) {
        if (!merged.has(fb.id)) merged.set(fb.id, fb);
      }

      return {
        account: entry.account,
        active: entry.active,
        tokenValid: Boolean(tokenOut?.trim()),
        projects: [...merged.values()],
      };
    }),
  );
}

export async function GET() {
  try {
    const [accounts, settings] = await Promise.all([
      listGcloudAccountsMetadata(),
      getSettings(),
    ]);
    return NextResponse.json({
      accounts,
      vertexBudgets: settings.vertexBudgets,
      hiddenVertexProjects: settings.hiddenVertexProjects,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to list Google Cloud accounts.",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;

  try {
    const body = (await request.json()) as {
      action?: "login" | "set_budget";
      projectId?: string;
      monthlyBudgetUsd?: number;
    };

    if (body.action === "set_budget") {
      const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
      const budget = Number(body.monthlyBudgetUsd);
      if (!projectId || !Number.isFinite(budget) || budget < 0) {
        return NextResponse.json(
          { error: "Valid projectId and non-negative monthlyBudgetUsd are required." },
          { status: 400 },
        );
      }
      const current = await getSettings();
      const nextBudgets = { ...current.vertexBudgets };
      if (budget === 0) {
        delete nextBudgets[projectId];
      } else {
        nextBudgets[projectId] = budget;
      }
      await updateSettings({ vertexBudgets: nextBudgets });
      return NextResponse.json({ ok: true, vertexBudgets: nextBudgets });
    }

    if (body.action === "login") {
      const previousActive = (
        await runGcloudSafe(["config", "get-value", "account"])
      )?.trim();

      try {
        await execFileAsync("gcloud", ["auth", "login", "--brief"], {
          timeout: 120_000,
          maxBuffer: 256 * 1024,
        });
      } finally {
        if (previousActive && previousActive !== "(unset)") {
          await runGcloudSafe(["config", "set", "account", previousActive]);
        }
      }

      const accounts = await listGcloudAccountsMetadata();
      return NextResponse.json({ ok: true, accounts });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to authenticate Google Cloud account.",
      },
      { status: 500 },
    );
  }
}
