import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { handleMcpRequest } from "../src/lib/mcp/server";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-mcp-"));
  previousDataDir = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = path.join(tempRoot, "data");
  fs.mkdirSync(process.env.TOKENSCOPE_DATA_DIR, { recursive: true });
});

afterEach(() => {
  if (previousDataDir === undefined) {
    delete process.env.TOKENSCOPE_DATA_DIR;
  } else {
    process.env.TOKENSCOPE_DATA_DIR = previousDataDir;
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("Local MCP server handles initialize, tools/list, and read-only tools/call", async () => {
  const initRes = await handleMcpRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
  });
  assert.equal((initRes?.result as { serverInfo: { name: string } }).serverInfo.name, "tokenscope-mcp");

  const listRes = await handleMcpRequest({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  const tools = (listRes?.result as { tools: Array<{ name: string }> }).tools;
  assert.equal(tools.length, 7);

  const freeRes = await handleMcpRequest({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "tokenscope_find_free_models", arguments: { localOnly: true } },
  });
  const text = ((freeRes?.result as { content: Array<{ text: string }> }).content[0].text);
  assert.equal(text.includes("Ollama"), true);

  const budgetRes = await handleMcpRequest({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "tokenscope_get_budget_status", arguments: {} },
  });
  assert.ok(budgetRes?.result);

  const unknownRes = await handleMcpRequest({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "tokenscope_delete_everything", arguments: {} },
  });
  assert.equal(unknownRes?.error?.code, -32601);
});
