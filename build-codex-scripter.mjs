import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL(".", import.meta.url));
const fork = join(project, "codex-scripter");
const compiled = join(fork, "build", "figma-plugin");
const output = join(project, ".bridge", "codex-scripter");
const manifestName = join(output, "manifest.json");
const bootstrapEnd = "\nawait runBridge();";
const localDomain = "http://localhost:47823";

execFileSync(process.execPath, ["misc/build-scriptenv.js"], { cwd: fork, stdio: "inherit" });
execFileSync(process.execPath, [
  "node_modules/figplug/bin/figplug", "build", "-O", "src/figma-plugin:build/figma-plugin",
], { cwd: fork, stdio: "inherit" });

const bootstrap = execFileSync(process.execPath, ["figma.mjs", "bootstrap", "--plugin"], {
  cwd: project,
  encoding: "utf8",
}).trimEnd();
if (!bootstrap.endsWith(bootstrapEnd)) throw new Error("Missing Scripter startup call.");

const [editor, panel, entry, license, manifestText] = await Promise.all([
  readFile(join(compiled, "plugin.js"), "utf8"),
  readFile(join(fork, "bridge-panel.html"), "utf8"),
  readFile(join(fork, "bridge-entry.js"), "utf8"),
  readFile(join(fork, "LICENSE"), "utf8"),
  readFile(join(compiled, "manifest.json"), "utf8"),
]);

const manifest = JSON.parse(manifestText);
let existing;
try {
  existing = JSON.parse(await readFile(manifestName, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
manifest.id = process.argv[2] || existing?.id || "1650371964253807449";
manifest.name = "Codex Scripter";
manifest.networkAccess = { allowedDomains: ["none"], devAllowedDomains: [localDomain] };

const plugin = `/*!
${license.trimEnd()}
*/
function openEditor() {
const exports = {};
${editor}
}
(async () => {
const BRIDGE_PANEL = ${JSON.stringify(panel)};
${bootstrap.slice(0, -bootstrapEnd.length)}
${entry}
})().catch(error => figma.closePlugin(String(error.message || error)));
`;

await mkdir(output, { recursive: true, mode: 0o700 });
await Promise.all([
  writeFile(manifestName, JSON.stringify(manifest, null, 2) + "\n"),
  writeFile(join(output, manifest.main), plugin, { mode: 0o600 }),
  copyFile(join(compiled, manifest.ui), join(output, manifest.ui)),
  copyFile(join(fork, "LICENSE"), join(output, "LICENSE")),
]);
console.log(manifestName);
