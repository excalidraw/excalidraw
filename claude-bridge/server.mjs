/**
 * Claude bridge for the Excalidraw "Claude" panel.
 *
 * Runs the Claude Agent SDK (which drives the Claude Code CLI) and streams the
 * results to the browser over SSE. Every person uses THEIR OWN Claude
 * subscription; nothing is shared.
 *
 * Two modes:
 *  - local (default): one user, uses the machine's own `claude login`.
 *      cd claude-bridge && pnpm install --ignore-workspace && pnpm start
 *  - multiuser (CLAUDE_BRIDGE_MODE=multiuser, used by docker-compose.plus.yml):
 *      sits behind the Plus server, which authenticates the user and adds
 *      `x-claude-user` + a shared `x-bridge-secret`. Each user gets an isolated
 *      Claude config dir under CLAUDE_BRIDGE_DATA and signs in to their own
 *      Claude account from the UI (`claude auth login`, code pasted back).
 *
 * It also serves the "Antigravity" panel under /claude-bridge/antigravity/*,
 * see antigravity.mjs, and the "Codex" panel under /claude-bridge/codex/*, see
 * codex.mjs.
 *
 * Claude can't touch files or run commands here: all built-in tools are
 * disabled. The only tools it gets draw on the canvas (the browser applies
 * them), see `buildTools`.
 */
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import os from "node:os";
import {
  query,
  createSdkMcpServer,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { isConversationId } from "./antigravity-core.mjs";
import { createAntigravity } from "./antigravity.mjs";
import { CANVAS_TOOLS, summarizeScene, systemPrompt } from "./canvas.mjs";
import {
  buildUserContent,
  findLoginUrl,
  isModelId,
  MAX_CHAT_BODY,
  toModelChoices,
  translateMessage,
  validateAttachments,
} from "./chat.mjs";
import { createCodex } from "./codex.mjs";
import {
  cliEnv,
  createChatSlots,
  isLoopback,
  shareInFlight,
  userDirs,
} from "./isolation.mjs";
import { createCodeLogins } from "./login.mjs";

const MULTIUSER = process.env.CLAUDE_BRIDGE_MODE === "multiuser";
const PORT = Number(process.env.CLAUDE_BRIDGE_PORT || 3016);
const HOST = process.env.CLAUDE_BRIDGE_HOST || "127.0.0.1";
const SECRET = process.env.CLAUDE_BRIDGE_SECRET || "";
const DATA_DIR = process.env.CLAUDE_BRIDGE_DATA || "/data";
const CLAUDE_BIN = process.env.CLAUDE_BIN || "";
const MAX_CONCURRENT = Number(process.env.CLAUDE_BRIDGE_MAX_CONCURRENT || 8);
const ALLOWED_ORIGINS = (
  process.env.CLAUDE_BRIDGE_ORIGINS ||
  "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001"
)
  .split(",")
  .map((s) => s.trim());
const MAX_BODY = 2 * 1024 * 1024;
const PREFIX = "/claude-bridge";

if (MULTIUSER && SECRET.length < 16) {
  console.error(
    "CLAUDE_BRIDGE_SECRET (16+ chars) is required in multiuser mode",
  );
  process.exit(1);
}

const SYSTEM_PROMPT = `${systemPrompt("Claude")}
You cannot read files from disk or run commands. If asked for something unrelated to drawing, answer briefly.`;

const sendJson = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const readBody = (req, limit = MAX_BODY) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

const looseElement = z.object({}).passthrough();

const buildTools = (emit) => {
  const op = (name, count) => ({
    content: [
      { type: "text", text: `${name}: ${count} item(s) sent to the canvas.` },
    ],
  });
  return createSdkMcpServer({
    name: "excalidraw",
    version: "1.0.0",
    tools: [
      tool(
        "add_elements",
        "Add elements to the canvas using Excalidraw's skeleton format (shapes with labels, text, arrows with start/end bindings, frames).",
        { elements: z.array(looseElement).min(1).max(300) },
        async ({ elements }) => {
          emit("ops", { op: "add", elements });
          return op("add_elements", elements.length);
        },
      ),
      tool(
        "update_elements",
        "Update existing elements by id. Each entry is {id, ...propertiesToChange} (e.g. x, y, width, height, strokeColor, backgroundColor, text).",
        { updates: z.array(looseElement).min(1).max(300) },
        async ({ updates }) => {
          emit("ops", { op: "update", updates });
          return op("update_elements", updates.length);
        },
      ),
      tool(
        "delete_elements",
        "Delete elements by id.",
        { ids: z.array(z.string()).min(1).max(300) },
        async ({ ids }) => {
          emit("ops", { op: "delete", ids });
          return op("delete_elements", ids.length);
        },
      ),
      tool(
        "clear_canvas",
        "Remove EVERYTHING from the canvas. Only when the user explicitly asks to start over.",
        {},
        async () => {
          emit("ops", { op: "clear" });
          return op("clear_canvas", 0);
        },
      ),
    ],
  });
};

// per-user identity & isolation -----------------------------------------------

const safeEqual = (a, b) => {
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
};

/** returns { id, workDir, … } or null when the caller isn't trusted */
const identify = (req) => {
  if (!MULTIUSER) {
    return { id: "local", configDir: undefined, workDir: os.tmpdir() };
  }
  const secret = req.headers["x-bridge-secret"];
  const userId = req.headers["x-claude-user"];
  if (
    typeof secret !== "string" ||
    !safeEqual(secret, SECRET) ||
    typeof userId !== "string" ||
    !/^[\w-]{1,64}$/.test(userId)
  ) {
    return null;
  }
  return { id: userId, ...userDirs(DATA_DIR, userId) };
};

const claudeBin = () => CLAUDE_BIN || "claude";

const runCli = (user, args, timeoutMs = 20000) =>
  new Promise((resolve) => {
    const p = spawn(claudeBin(), args, {
      env: cliEnv(user, MULTIUSER),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.on("error", () => resolve({ code: -1, out }));
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
  });

const readStatus = async (user) => {
  const { out } = await runCli(user, ["auth", "status"]);
  try {
    const json = JSON.parse(out.slice(out.indexOf("{")));
    return {
      loggedIn: !!json.loggedIn,
      email: json.email || json.account?.email || null,
      plan: json.subscriptionType || null,
    };
  } catch {
    return { loggedIn: false, email: null, plan: null };
  }
};

const sharedStatus = shareInFlight(readStatus);
const getStatus = (user) => sharedStatus(user.id, user);

const MODELS_TTL = 10 * 60 * 1000;
const modelCache = new Map(); // userId -> { at, models }

/**
 * The models this user's account offers, as Claude Code's own picker lists
 * them. Only asks the CLI; no prompt is sent, so it uses none of the plan.
 */
const readModels = async (user) => {
  const cached = modelCache.get(user.id);
  if (cached && Date.now() - cached.at < MODELS_TTL) {
    return cached.models;
  }
  let end;
  const ended = new Promise((resolve) => (end = resolve));
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  let session;
  try {
    session = query({
      // an input stream that sends nothing keeps the CLI up for the question
      prompt: (async function* () {
        await ended;
      })(),
      options: {
        abortController: abort,
        cwd: user.workDir,
        env: cliEnv(user, MULTIUSER),
        pathToClaudeCodeExecutable: CLAUDE_BIN || undefined,
        settingSources: [],
        tools: [],
      },
    });
    const models = toModelChoices(await session.supportedModels());
    modelCache.set(user.id, { at: Date.now(), models });
    return models;
  } finally {
    clearTimeout(timer);
    end();
    session?.close();
  }
};

const sharedModels = shareInFlight(readModels);
const listModels = (user) => sharedModels(user.id, user);

// interactive `claude auth login`: prints a URL, then waits for the code the
// user gets after authorizing in their browser
const logins = createCodeLogins(findLoginUrl);

const startLogin = (user) =>
  logins.start(user.id, () =>
    spawn(claudeBin(), ["auth", "login", "--claudeai"], {
      env: { ...cliEnv(user, MULTIUSER), BROWSER: "true" },
      stdio: ["pipe", "pipe", "pipe"],
    }),
  );

const submitCode = (user, code) =>
  logins.submit(user.id, code, async () => (await getStatus(user)).loggedIn);

// request handlers --------------------------------------------------------------

const slots = createChatSlots(MAX_CONCURRENT);

const handleChat = async (req, res, user) => {
  let payload;
  let attachments;
  try {
    payload = JSON.parse(await readBody(req, MAX_CHAT_BODY));
    attachments = validateAttachments(payload.attachments);
  } catch (e) {
    return sendJson(res, 400, { error: String(e.message || e) });
  }
  const { message, sessionId, scene, model } = payload;
  if (typeof message !== "string" || !message.trim()) {
    return sendJson(res, 400, { error: "message is required" });
  }
  if (model !== undefined && !isModelId(model)) {
    return sendJson(res, 400, { error: "Unknown model" });
  }
  // resume also accepts a transcript's file path: only ids may get through
  if (sessionId && !isConversationId(sessionId)) {
    return sendJson(res, 400, { error: "Unknown conversation" });
  }
  // built before a slot is taken, so bad input can't leave the user stuck
  const promptText = `${summarizeScene(
    scene,
  )}\n\n---\nUser request:\n${message}`;
  const slot = slots.take("claude", user.id, "Claude");
  if (!slot.release) {
    return sendJson(res, slot.status, { error: slot.error });
  }

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const emit = (event, data) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  const abort = new AbortController();
  res.on("close", () => abort.abort());

  // Files need content blocks, which the SDK takes as a stream of user turns.
  // The stream stays open until the answer is complete so canvas tools work.
  let finish = () => {};
  const finished = new Promise((resolve) => (finish = resolve));
  const prompt = attachments.length
    ? (async function* () {
        yield {
          type: "user",
          message: {
            role: "user",
            content: buildUserContent(promptText, attachments),
          },
          parent_tool_use_id: null,
          session_id: sessionId || "",
        };
        await finished;
      })()
    : promptText;

  try {
    const stream = query({
      prompt,
      options: {
        abortController: abort,
        cwd: user.workDir,
        env: cliEnv(user, MULTIUSER),
        pathToClaudeCodeExecutable: CLAUDE_BIN || undefined,
        // "default" means: whatever the account's default is
        model: model === "default" ? undefined : model,
        resume: sessionId || undefined,
        systemPrompt: SYSTEM_PROMPT,
        settingSources: [],
        tools: [],
        mcpServers: { excalidraw: buildTools(emit) },
        allowedTools: CANVAS_TOOLS.map((n) => `mcp__excalidraw__${n}`),
        permissionMode: "dontAsk",
        includePartialMessages: true,
        maxTurns: 12,
      },
    });

    for await (const msg of stream) {
      translateMessage(msg, emit, friendlyError);
      if (msg.type === "result") {
        finish();
      }
    }
  } catch (e) {
    if (!abort.signal.aborted) {
      emit("error", {
        code: "bridge",
        message: friendlyError("bridge", e?.message),
      });
    }
  } finally {
    finish();
    slot.release();
    res.end();
  }
};

const friendlyError = (code, detail) => {
  switch (code) {
    case "authentication_failed":
    case "oauth_org_not_allowed":
      return MULTIUSER
        ? "Your Claude account isn't connected (or the sign-in expired). Connect it and try again."
        : "Claude Code isn't signed in on this machine. Run `claude login` in a terminal, then try again.";
    case "rate_limit":
      return "Your Claude plan's usage limit was reached. Try again later.";
    case "model_not_found":
      return "Your Claude plan can't use this model. Pick another one.";
    case "billing_error":
    case "account_on_hold":
      return "There is a problem with your Claude account or plan.";
    default:
      return detail ? String(detail).slice(0, 400) : `Claude error: ${code}`;
  }
};

const agentOptions = {
  prefix: PREFIX,
  multiuser: MULTIUSER,
  // where the local agent processes reach this bridge
  mcpOrigin: `http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}`,
  slots,
  sendJson,
  readBody,
};
const antigravity = createAntigravity(agentOptions);
const codex = createCodex(agentOptions);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://bridge");
    if (req.method === "GET" && url.pathname === `${PREFIX}/health`) {
      return sendJson(res, 200, { ok: true });
    }

    const origin = req.headers.origin;
    if (!MULTIUSER) {
      // Browsers always send Origin on cross-origin POST/fetch; refuse other
      // sites so a random web page can't spend the user's subscription.
      if (origin && !ALLOWED_ORIGINS.includes(origin)) {
        return sendJson(res, 403, { error: "Origin not allowed" });
      }
      if (origin) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("access-control-allow-headers", "content-type");
        res.setHeader("vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
    }

    // the agents' own processes call back for the canvas tools: they prove
    // themselves with the turn's secret address, not as a user
    if (
      (await antigravity.mcp(req, res, url)) ||
      (await codex.mcp(req, res, url))
    ) {
      return;
    }

    const user = identify(req);
    if (!user) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }

    if (
      (await antigravity.handle(req, res, url, user)) ||
      (await codex.handle(req, res, url, user))
    ) {
      return;
    }

    if (req.method === "GET" && url.pathname === `${PREFIX}/status`) {
      return sendJson(res, 200, {
        mode: MULTIUSER ? "multiuser" : "local",
        // keeps saved chats apart in a shared browser
        user: user.key,
        ...(await getStatus(user)),
      });
    }
    if (req.method === "GET" && url.pathname === `${PREFIX}/models`) {
      try {
        return sendJson(res, 200, { models: await listModels(user) });
      } catch (e) {
        console.error("models:", e?.message || e);
        return sendJson(res, 500, { error: "Couldn't load the model list." });
      }
    }
    if (req.method === "POST" && url.pathname === `${PREFIX}/auth/login`) {
      try {
        return sendJson(res, 200, { url: await startLogin(user) });
      } catch (e) {
        return sendJson(res, 500, { error: String(e.message || e) });
      }
    }
    if (req.method === "POST" && url.pathname === `${PREFIX}/auth/code`) {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return sendJson(res, 400, { error: "Invalid JSON" });
      }
      const code = typeof body.code === "string" ? body.code.trim() : "";
      // the CLI only accepts `code#state`; anything else would just hang
      if (!/^[\w.~+/=-]{4,256}#[\w.~+/=-]{4,256}$/.test(code)) {
        return sendJson(res, 400, {
          error:
            "That doesn't look like the full sign-in code. Paste all of it, including the part after #.",
        });
      }
      const result = await submitCode(user, code);
      modelCache.delete(user.id);
      return sendJson(
        res,
        result.ok ? 200 : 400,
        result.ok ? { loggedIn: true } : { error: result.message },
      );
    }
    if (req.method === "POST" && url.pathname === `${PREFIX}/auth/logout`) {
      logins.cancel(user.id);
      await runCli(user, ["auth", "logout"]);
      modelCache.delete(user.id);
      return sendJson(res, 200, { loggedIn: false });
    }
    if (req.method === "POST" && url.pathname === `${PREFIX}/chat`) {
      // awaited, so a failure is caught here instead of ending the process
      return await handleChat(req, res, user);
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: "Internal error" });
    else res.end();
  }
});

// local mode has no authentication: anyone who reaches it spends this sign-in
if (!MULTIUSER && !isLoopback(HOST)) {
  console.error(
    "Local mode shares your sign-in with whoever can connect, so it only listens on 127.0.0.1. For several users set CLAUDE_BRIDGE_MODE=multiuser.",
  );
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(
    `Claude bridge (${
      MULTIUSER ? "multiuser" : "local"
    }) on http://${HOST}:${PORT}${PREFIX}`,
  );
  if (!MULTIUSER) {
    console.log(
      "Uses your local Claude Code login. Run `claude login` first if needed.",
    );
  }
});
