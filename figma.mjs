import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { getAsset, isSea } from "node:sea";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const port = 47823;
const ipv4Loopback = "127.0.0.1";
const address = `${ipv4Loopback}:${port}`;
const pluginAddress = `localhost:${port}`;
const baseURL = `http://${address}`;
const pluginURL = `http://${pluginAddress}`;
const packaged = isSea();
const installURL = packaged ? pathToFileURL(process.execPath) : import.meta.url;
const launcher = packaged ? basename(process.execPath) : "node figma.mjs";
const secretsDir = new URL("./.bridge/", installURL);
const secretsFile = new URL("secrets.json", secretsDir);
const maxBodyBytes = 16 * 1024 * 1024;
const sessionLifetime = 6_000;
const commandTimeout = 30_000;
const openApp = promisify(execFile);
const runnerRoutes = new Set(["/poll", "/result"]);
const browserOrigins = new Set([
  baseURL, pluginURL, "https://scripter.rsms.me", "https://www.figma.com", "https://figma.com", "null",
]);
const editorDir = fileURLToPath(new URL("./codex-scripter/docs/", installURL));
const editorTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".json", "application/json"],
  [".wasm", "application/wasm"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".ttf", "font/ttf"],
  [".ts", "text/plain; charset=utf-8"],
]);

async function loadSecrets() {
  await mkdir(secretsDir, { recursive: true, mode: 0o700 });
  try {
    const secrets = {
      cli: randomBytes(32).toString("hex"),
      scripter: randomBytes(32).toString("hex"),
    };
    await writeFile(secretsFile, JSON.stringify(secrets), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return JSON.parse(await readFile(secretsFile, "utf8"));
}

function reply(response, code, payload) {
  response.writeHead(code, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function receive(request) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new Error("Expected application/json.");
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw new Error("Request exceeds 16 MiB.");
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a JSON object.");
  }
  return value;
}

async function serveEditor(request, response) {
  try {
    const url = new URL(request.url, baseURL);
    const relative = decodeURIComponent(url.pathname.slice(1)) || "index.html";
    const file = resolve(editorDir, relative);
    if (!file.startsWith(resolve(editorDir) + sep)) return reply(response, 404, { error: "Not found." });
    const type = editorTypes.get(extname(file));
    if (!type) return reply(response, 404, { error: "Not found." });
    const content = await readFile(file);
    response.writeHead(200, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });
    response.end(content);
  } catch {
    reply(response, 404, { error: "Editor asset not found." });
  }
}

async function serve(secrets) {
  const sessions = new Map();
  let job;

  const handleRequest = async (request, response) => {
    if (request.headers.host !== address && request.headers.host !== pluginAddress) {
      return reply(response, 403, { error: "Unexpected Host." });
    }
    if (request.method === "GET") {
      return serveEditor(request, response);
    }

    const fromRunner = runnerRoutes.has(request.url);
    const origin = request.headers.origin;
    if (origin && (!fromRunner || !browserOrigins.has(origin))) {
      return reply(response, 403, { error: "Unexpected browser origin." });
    }
    if (origin) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Vary", "Origin");
    }
    if (origin && request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Allow-Private-Network": "true",
      });
      return response.end();
    }
    const secret = fromRunner ? secrets.scripter : secrets.cli;
    if (request.headers.authorization !== `Bearer ${secret}`) {
      return reply(response, 401, { error: "Invalid bridge key." });
    }
    if (request.method !== "POST") {
      return reply(response, 405, { error: "Use POST." });
    }

    try {
      const body = await receive(request);
      const now = Date.now();
      for (const [id, session] of sessions) {
        if (now - session.seen > sessionLifetime) sessions.delete(id);
      }

      switch (request.url) {
        case "/poll": {
          if (typeof body.session !== "string" || typeof body.page !== "string") {
            return reply(response, 400, { error: "Missing session or page." });
          }
          sessions.set(body.session, {
            page: body.page,
            pageId: body.pageId,
            client: typeof body.client === "string" ? body.client : undefined,
            seen: now,
          });
          if (!job || job.session !== body.session || job.claimed) return reply(response, 200, {});
          job.claimed = true;
          return reply(response, 200, { task: { id: job.id, ...job.command } });
        }
        case "/result": {
          if (!job?.claimed || job.id !== body.id || job.session !== body.session) {
            return reply(response, 409, { error: "The command has already expired." });
          }
          job.finish(body.ok ? 200 : 422, body.ok ? body.result : { error: body.error });
          return reply(response, 200, {});
        }
        case "/status":
          return reply(response, 200, {
            busy: Boolean(job),
            sessions: [...sessions.entries()].map(([id, session]) => ({
              id, page: session.page, pageId: session.pageId, client: session.client,
            })),
          });
        case "/run": {
          if (job) return reply(response, 409, { error: "A command is already running." });
          if (sessions.size === 0) {
            return reply(response, 409, { code: "NO_SESSION", error: "No Codex Scripter session." });
          }
          if (sessions.size > 1) {
            return reply(response, 409, { error: "Multiple Scripter sessions. Leave only the target session running." });
          }
          const current = {
            id: randomUUID(),
            session: sessions.keys().next().value,
            command: { action: body.action, payload: body.payload },
            claimed: false,
            finish(code, payload) {
              clearTimeout(timeout);
              job = undefined;
              if (!response.destroyed) reply(response, code, payload);
            },
          };
          const timeout = setTimeout(() => {
            current.finish(504, { error: current.claimed
              ? "Scripter picked up the command but did not confirm the result. Check the canvas before retrying."
              : "Scripter did not pick up the command." });
          }, commandTimeout);
          response.once("close", () => {
            if (job === current && !current.claimed) current.finish(499, {});
          });
          job = current;
          return;
        }
        default:
          return reply(response, 404, { error: "Unknown route." });
      }
    } catch (error) {
      if (!response.destroyed) reply(response, 400, { error: error.message });
    }
  };

  const server = createServer(handleRequest);
  server.on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? `Address already in use: ${address}` : error.message);
    process.exitCode = 1;
  });
  server.listen(port, ipv4Loopback, () => {
    const ipv6Server = createServer(handleRequest);
    const ready = () => console.log(`Scripter bridge is listening on ${pluginURL}`);
    ipv6Server.on("error", (error) => {
      if (["EAFNOSUPPORT", "EADDRNOTAVAIL", "EPROTONOSUPPORT"].includes(error.code)) {
        ready();
        return;
      }
      console.error(error.message);
      process.exitCode = 1;
      server.close();
    });
    ipv6Server.listen(port, "::1", ready);
  });
}

async function request(route, secret, data = {}) {
  const body = JSON.stringify(data);
  if (Buffer.byteLength(body) > maxBodyBytes) throw new Error("Request exceeds 16 MiB.");
  let response;
  try {
    response = await fetch(baseURL + route, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(commandTimeout + 5_000),
    });
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") throw new Error(`Start the bridge with: ${launcher} serve`);
    throw error;
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { code: result.code });
  return result;
}

function show(result) {
  console.log(JSON.stringify(result, null, 2));
}

function fileKeyFromLink(link) {
  const url = new URL(link);
  const match = url.pathname.match(/^\/(?:design|file)\/([A-Za-z0-9]+)(?:\/|$)/);
  if (url.protocol !== "https:" || !["www.figma.com", "figma.com"].includes(url.hostname) || !match) {
    throw new Error("Provide a link to a Figma Design file.");
  }
  return match[1];
}

async function connect(secret, link) {
  const fileKey = link ? fileKeyFromLink(link) : undefined;
  const current = await request("/status", secret);
  if (current.sessions.length === 1) return current;
  if (current.sessions.length > 1) throw new Error("Multiple Scripter sessions. Leave only the target session running.");
  if (process.platform !== "darwin") throw new Error("Open Codex Scripter in the target Figma file.");

  const helper = fileURLToPath(new URL("./macos/Figma Bridge Control.app", installURL));
  try {
    await access(join(helper, "Contents/MacOS/LaunchScripter"));
  } catch {
    throw new Error("Run npm run build:macos in the bridge folder, or open Codex Scripter in Figma Desktop.");
  }
  const work = await mkdtemp(join(tmpdir(), "figma-bridge-connect-"));
  const resultPath = join(work, "result.txt");
  try {
    await openApp("/usr/bin/open", ["-n", "-W", "-a", helper, "--args", resultPath, ...(fileKey ? [fileKey] : [])], { timeout: 45_000 });
    const result = await readFile(resultPath, "utf8");
    if (result !== "STARTED") throw new Error(result);
  } finally {
    await rm(work, { recursive: true, force: true });
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    const state = await request("/status", secret);
    if (state.sessions.length === 1 && state.sessions[0].client === "codex-scripter") return state;
    if (state.sessions.length > 1) throw new Error("Multiple Scripter sessions. Leave only the target session running.");
    await delay(350);
  }
  throw new Error("Codex Scripter did not connect after the Figma menu action.");
}

async function runCommand(secret, action, payload) {
  const data = { action, payload };
  try {
    return await request("/run", secret, data);
  } catch (error) {
    if (error.code !== "NO_SESSION" || process.platform !== "darwin") throw error;
    await connect(secret);
    return request("/run", secret, data);
  }
}

async function saveFrame(secret, file, id) {
  const layout = await runCommand(secret, "export", { id });
  if (layout.type !== "frame" || !layout.sourceId) throw new Error("Figma did not return a frame.");
  const destination = resolve(file);
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, ".figma-export-"));
  try {
    const stagedFile = join(staging, "frame.json");
    const pretty = JSON.stringify(layout, null, 2) + "\n";
    await writeFile(stagedFile, Buffer.byteLength(pretty) <= maxBodyBytes ? pretty : JSON.stringify(layout) + "\n");
    await rename(stagedFile, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  show({
    file: destination,
    frame: { id: layout.sourceId, name: layout.name, width: layout.width, height: layout.height },
    notes: layout.exportNotes ?? [],
  });
}

async function main() {
  const [action = packaged ? "serve" : undefined, file, name] = process.argv.slice(2);
  const navigation = ["selection", "pages", "page", "layers", "select", "focus", "rename"];
  const imports = ["layout", "svg", "image"];
  if (packaged && action === "license") {
    process.stdout.write(getAsset("node-license", "utf8"));
    return;
  }
  if (!["serve", "bootstrap", "status", "connect", "export", ...navigation, ...imports].includes(action)) {
    const license = packaged ? "|license" : "";
    console.log(`Usage: ${launcher} serve|bootstrap|status|connect [FIGMA_URL]|selection|pages|page ID|layers [ID]|select ID|focus ID|rename ID NAME|export FILE [FRAME_ID]|layout FILE [--with-id]|svg FILE|image FILE${license}`);
    return;
  }
  const secrets = await loadSecrets();
  if (action === "serve") return serve(secrets);
  if (action === "bootstrap") {
    const source = packaged
      ? getAsset("scripter.js", "utf8")
      : await readFile(new URL("./scripter.js", installURL), "utf8");
    process.stdout.write(source
      .replace('"BRIDGE_URL"', JSON.stringify(file === "--plugin" ? pluginURL : baseURL))
      .replace('"SCRIPTER_KEY"', JSON.stringify(secrets.scripter)));
    return;
  }
  if (action === "status") return show(await request("/status", secrets.cli));
  if (action === "connect") return show(await connect(secrets.cli, file));
  if (action === "export") {
    if (!file) throw new Error(`Usage: ${launcher} export FILE [FRAME_ID]`);
    return saveFrame(secrets.cli, file, name);
  }
  if (navigation.includes(action)) {
    if (["page", "select", "focus", "rename"].includes(action) && !file) {
      throw new Error(`Usage: ${launcher} ${action} ID${action === "rename" ? " NAME" : ""}`);
    }
    if (action === "rename" && !name?.trim()) throw new Error("Provide a new layer name.");
    return show(await runCommand(secrets.cli, action, { id: file, name }));
  }
  if (!file) throw new Error(`Usage: ${launcher} ${action} FILE`);
  const assetLimit = action === "image" ? maxBodyBytes * 3 / 4 - 1024 : maxBodyBytes;
  if ((await stat(file)).size > assetLimit) throw new Error("Input file is too large.");
  const input = await readFile(file);
  let payload = { name: basename(file), data: input.toString("utf8") };
  if (action === "layout") {
    if (name && name !== "--with-id") throw new Error(`Usage: ${launcher} layout FILE [--with-id]`);
    payload = JSON.parse(payload.data);
    if (name === "--with-id" && payload?.type === "frame") payload.nameWithId = true;
  }
  if (action === "image") payload.data = input.toString("base64");
  return show(await runCommand(secrets.cli, action, payload));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
