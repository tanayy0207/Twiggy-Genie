import { spawn } from "node:child_process";
import path from "node:path";

const BASE = process.env.TWIGGY_URL ?? "http://127.0.0.1:8787";
const NPX_CLI = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");

function runInspector(token: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        NPX_CLI,
        "--yes",
        "@modelcontextprotocol/inspector",
        "--cli",
        `${BASE}/mcp`,
        "--header",
        `Authorization: Bearer ${token}`,
        "--format",
        "json",
        ...args,
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function redact(text: string, token: string) {
  return text.split(token).join("[token]");
}

async function main() {
  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`Twiggy server is not running at ${BASE}`);

  const tokenResponse = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = await tokenResponse.json();
  if (!token) throw new Error("eval token was not returned");

  const listed = await runInspector(token, ["--method", "tools/list"]);
  const search = await runInspector(token, [
    "--method",
    "tools/call",
    "--tool-name",
    "search_restaurants",
    "--tool-arg",
    "cuisine=South Indian",
    "--tool-arg",
    "min_rating=4",
  ]);
  const menu = await runInspector(token, [
    "--method",
    "tools/call",
    "--tool-name",
    "get_menu",
    "--tool-arg",
    "restaurant_id=R001",
  ]);
  const peanut = await runInspector(token, [
    "--method",
    "tools/call",
    "--tool-name",
    "add_to_cart",
    "--tool-arg",
    "dish_id=D0010",
    "--tool-arg",
    "quantity=1",
  ]);
  const added = await runInspector(token, [
    "--method",
    "tools/call",
    "--tool-name",
    "add_to_cart",
    "--tool-arg",
    "dish_id=D0001",
    "--tool-arg",
    "quantity=1",
  ]);
  const preview = await runInspector(token, ["--method", "tools/call", "--tool-name", "preview_order"]);

  function parseInspector(stdout: string) {
    const line = stdout
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part.startsWith("{"));
    return line ? JSON.parse(line) : { raw: stdout };
  }

  const listedJson = parseInspector(listed.stdout);
  const searchJson = parseInspector(search.stdout);
  const menuJson = parseInspector(menu.stdout);
  const peanutJson = parseInspector(peanut.stdout);
  const addedJson = parseInspector(added.stdout);
  const previewJson = parseInspector(preview.stdout);
  const tools = (listedJson.result?.tools ?? []).map((tool: { name: string }) => tool.name).sort();
  const requiredTools = [
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ];

  const report = {
    client: "MCP Inspector CLI",
    endpoint: `${BASE}/mcp`,
    tools,
    required_tools_present: requiredTools.every((name) => tools.includes(name)),
    search_count: searchJson.result?.structuredContent?.count ?? null,
    menu_restaurant: menuJson.result?.structuredContent?.restaurant?.name ?? null,
    menu_first_dish: menuJson.result?.structuredContent?.dishes?.[0]?.id ?? null,
    peanut_blocked: peanut.code === 5 && peanutJson.result?.isError === true,
    peanut_error: peanutJson.result?.content?.[0]?.text ?? null,
    added_dish: addedJson.result?.structuredContent?.items?.[0]?.dish_id ?? null,
    cart_total: addedJson.result?.structuredContent?.total ?? null,
    preview_has_confirmation: Boolean(previewJson.result?.structuredContent?.confirmation_id),
    preview_address: previewJson.result?.structuredContent?.delivery_address ?? null,
  };

  console.log(redact(JSON.stringify(report, null, 2), token));
  if (
    listed.code !== 0 ||
    search.code !== 0 ||
    menu.code !== 0 ||
    added.code !== 0 ||
    preview.code !== 0 ||
    requiredTools.some((name) => !tools.includes(name)) ||
    !report.peanut_blocked
  ) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
