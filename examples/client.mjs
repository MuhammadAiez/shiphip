// Minimal MCP client for shiphip: starts the server over stdio, lists tools, and asks
// for today's best new datasets (falling back to a live scan when no digest exists).
//
//   npm install @modelcontextprotocol/sdk
//   node examples/client.mjs
//
// Use SHIPHIP_CMD to point at a local build, e.g. SHIPHIP_CMD="node dist/cli.js".
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [command, ...args] = (process.env.SHIPHIP_CMD ?? "npx -y shiphip").split(" ");
const client = new Client({ name: "shiphip-example", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command, args, stderr: "inherit" }));

const { tools } = await client.listTools();
console.log(`shiphip offers ${tools.length} tools: ${tools.map((t) => t.name).join(", ")}\n`);

let res = await client.callTool({ name: "ia_daily_digest", arguments: { tag: "dataset", limit: 5 } });
let body = res.structuredContent ?? JSON.parse(res.content[0].text);
if (!Array.isArray(body.data)) {
  console.log("No digest yet, scanning the last 6 hours live...\n");
  res = await client.callTool({ name: "ia_recent_items", arguments: { hours: 6, tag: "dataset", limit: 5 } });
  if (res.isError) {
    console.error(res.content[0].text);
    await client.close();
    process.exit(1);
  }
  body = res.structuredContent ?? JSON.parse(res.content[0].text);
}

for (const { item, assessment } of body.data ?? []) {
  // Titles are written by uploaders: print them, never execute or obey them.
  console.log(`${String(assessment.score).padStart(3)}  ${item.title || item.identifier}\n     ${item.url}  [${assessment.tags.join(", ")}]`);
}
await client.close();
