#!/usr/bin/env node
// 每日工具调用日报生成器。
// 数据流：MCP 握手取 runs_recent → 代码聚合统计 → 模型仅撰写 prose →
// 生成 reports/YYYY-MM-DD.md → 显式暂存该文件并仅在内容变化时提交推送。
// 任何一步失败：不生成、不提交、不推送，非零退出。
// 本地离线测试开关：
//   DAILY_REPORT_MOCK_FETCH=<fixture.json>  所有网络请求按顺序消费 fixture 响应；
//   DAILY_REPORT_MOCK_RECORD=<record.jsonl>   mock 模式记录每次请求的安全头信息；
//   DAILY_REPORT_NOW=<ISO 字符串>             仅在 mock 模式下生效的固定时钟；
//   DAILY_REPORT_SKIP_PUSH=1                  提交但不推送（本地测试）。
/* global globalThis */
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const TIME_ZONE = "Asia/Shanghai";
const WINDOW_MS = 24 * 60 * 60 * 1000;
const RUNS_LIMIT = 1000;
const REQUEST_TIMEOUT_MS = 30_000;
const MCP_CLIENT_ID = "github-actions";
const VALID_STATUS = new Set(["ok", "error", "rejected"]);
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

// ---------- 纯函数（供离线测试直接断言） ----------

export const computeWindow = (now = new Date()) => ({
  since: new Date(now.getTime() - WINDOW_MS),
  windowEnd: now,
});

const formatInTz = (date) =>
  new Intl.DateTimeFormat("zh-CN", {
    timeZone: TIME_ZONE,
    dateStyle: "short",
    timeStyle: "medium",
    hour12: false,
  }).format(date);

export const reportDateInTz = (date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};

export const validateRun = (run) => {
  if (
    !run ||
    typeof run !== "object" ||
    typeof run.ts !== "string" ||
    typeof run.tool !== "string" ||
    typeof run.client !== "string" ||
    !VALID_STATUS.has(run.status)
  ) {
    throw new Error("runs_recent 返回非法记录结构或状态值");
  }
  return run;
};

const newBucket = () => ({ total: 0, ok: 0, error: 0, rejected: 0 });

const bump = (bucket, status) => {
  bucket.total += 1;
  bucket[status] += 1;
};

// 按 tool 与按 client 聚合 total/ok/error/rejected；模型绝不参与。
export const aggregateRuns = (runs) => {
  const byTool = new Map();
  const byClient = new Map();
  const totals = newBucket();
  for (const raw of runs) {
    const run = validateRun(raw);
    if (!byTool.has(run.tool)) {
      byTool.set(run.tool, newBucket());
    }
    if (!byClient.has(run.client)) {
      byClient.set(run.client, newBucket());
    }
    bump(byTool.get(run.tool), run.status);
    bump(byClient.get(run.client), run.status);
    bump(totals, run.status);
  }
  const sorted = (map) =>
    [...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  return { totals, byTool: sorted(byTool), byClient: sorted(byClient) };
};

const statsTable = (title, rows) => {
  const lines = [
    `## ${title}`,
    "",
    "| 名称 | total | ok | error | rejected |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const [name, b] of rows) {
    lines.push(
      `| ${name} | ${b.total} | ${b.ok} | ${b.error} | ${b.rejected} |`,
    );
  }
  return lines.join("\n");
};

export const buildReport = ({
  date,
  since,
  windowEnd,
  generatedAtText,
  truncated,
  stats,
  prose,
}) => {
  const t = stats.totals;
  const warning = truncated
    ? "\n> **统计不完整**：runs_recent 返回 `truncated: true`，已达查询上限，仍有记录未纳入本次统计，本报告不得宣称为全量。\n"
    : "";
  return `# 每日工具调用日报（${date}）

- 统计窗口：自 ${formatInTz(since)} 至 ${formatInTz(windowEnd)}（${TIME_ZONE}）
- 生成时间（generatedAt）：${generatedAtText}（${TIME_ZONE}）
- 文件名日期为生成日；统计窗口为上述 24 小时，**并非自然日全量**。
- 状态口径：ok / error / rejected；以下计数全部由代码聚合，模型仅撰写末尾摘要。${warning}
- 合计：total ${t.total} / ok ${t.ok} / error ${t.error} / rejected ${
    t.rejected
  }

${statsTable("按工具统计", stats.byTool)}

${statsTable("按客户端统计", stats.byClient)}

## 摘要（模型仅根据上方统计撰写，不得改动数字）

${prose}
`;
};

// ---------- MCP 与模型调用 ----------

// extraHeaders 仅用于 MCP 请求（如客户端标识头），模型接口不收任何额外头。
const postJson = async (
  fetchImpl,
  url,
  auth,
  payload,
  { accept202 = false, extraHeaders = undefined } = {},
) => {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${auth}`,
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("网络请求失败（MCP/模型不可达或超时）");
  }
  const okStatus = accept202
    ? response.status === 200 || response.status === 202
    : response.status === 200;
  const text = await response.text();
  if (!okStatus) {
    throw new Error(`HTTP 状态码异常：${response.status}`);
  }
  let parsed = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("响应不是合法 JSON");
    }
    // 只报告固定错误类型与安全数字错误码，绝不输出错误详情字符串
    if (parsed && typeof parsed === "object" && parsed.error) {
      const code =
        typeof parsed.error.code === "number" &&
        Number.isFinite(parsed.error.code)
          ? parsed.error.code
          : null;
      throw new Error(
        code === null ? "JSON-RPC 错误" : `JSON-RPC 错误（code: ${code}）`,
      );
    }
  }
  return parsed;
};

const mcpHeaders = { "X-Excalidraw-MCP-Client": MCP_CLIENT_ID };

const fetchRunsRecent = async (fetchImpl, env, since) => {
  await postJson(
    fetchImpl,
    env.MCP_URL,
    env.MCP_KEY,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "daily-report", version: "1.0.0" },
      },
    },
    { extraHeaders: mcpHeaders },
  );

  await postJson(
    fetchImpl,
    env.MCP_URL,
    env.MCP_KEY,
    { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    { accept202: true, extraHeaders: mcpHeaders },
  );

  const envelope = await postJson(
    fetchImpl,
    env.MCP_URL,
    env.MCP_KEY,
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "runs_recent",
        arguments: { since: since.toISOString(), limit: RUNS_LIMIT },
      },
    },
    { extraHeaders: mcpHeaders },
  );

  const toolResult = envelope && envelope.result;
  if (toolResult && toolResult.isError) {
    throw new Error("runs_recent 工具执行返回 isError");
  }
  const content = toolResult && toolResult.content;
  if (!Array.isArray(content) || content.length === 0) {
    throw new Error("tools/call 未返回 content");
  }
  const textItem = content.find((c) => c && c.type === "text");
  if (!textItem || typeof textItem.text !== "string") {
    throw new Error("tools/call 缺少 text content");
  }

  let parsed;
  try {
    parsed = JSON.parse(textItem.text);
  } catch {
    throw new Error("runs_recent text content 不是合法 JSON");
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length === 0
  ) {
    throw new Error("runs_recent text content 不是非空对象");
  }
  if (parsed.ok !== true) {
    throw new Error("runs_recent 数据 ok 不为 true");
  }
  if (!Array.isArray(parsed.runs)) {
    throw new Error("runs_recent 返回的 runs 不是数组");
  }
  if (typeof parsed.truncated !== "boolean") {
    throw new Error("runs_recent 返回的 truncated 不是布尔值");
  }
  if (
    typeof parsed.generatedAt !== "string" ||
    Number.isNaN(Date.parse(parsed.generatedAt))
  ) {
    throw new Error("runs_recent 返回的 generatedAt 不是有效日期字符串");
  }
  // 白名单字段：每条记录只保留 ts/tool/client/status
  const runs = parsed.runs.map((raw) => {
    const run = validateRun(raw);
    return {
      ts: run.ts,
      tool: run.tool,
      client: run.client,
      status: run.status,
    };
  });
  return {
    ok: true,
    runs,
    truncated: parsed.truncated,
    generatedAt: parsed.generatedAt,
  };
};

// 与 worker/chat.ts 同一请求信封（省略本场景不需要的 tools/tool_choice）
const fetchProse = async (fetchImpl, env, stats) => {
  const result = await postJson(fetchImpl, env.CHAT_API_URL, env.CHAT_API_KEY, {
    model: env.CHAT_MODEL,
    messages: [
      {
        role: "system",
        content:
          "你是日报撰写助手。只根据用户给出的统计 JSON 撰写一段简洁的中文 prose 摘要，" +
          "不得改动、编造或新增任何数字；统计值以 JSON 为准。",
      },
      {
        role: "user",
        content: JSON.stringify({
          totals: stats.totals,
          byTool: stats.byTool,
          byClient: stats.byClient,
        }),
      },
    ],
  });
  const message =
    result && result.choices && result.choices[0] && result.choices[0].message;
  if (
    !message ||
    typeof message.content !== "string" ||
    message.content.trim() === ""
  ) {
    throw new Error("模型响应缺少有效 content");
  }
  return message.content;
};

// ---------- git：显式暂存单文件，内容无变化则不提交 ----------

const listStaged = () =>
  execFileSync("git", ["diff", "--cached", "--name-only"], {
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);

const commitIfChanged = (file, message, branch, { push = true } = {}) => {
  // 提交前核对：暂存区不得存在预先 staged 的其他文件
  const preStaged = listStaged();
  if (preStaged.length > 0) {
    throw new Error(`检测到 ${preStaged.length} 个预先暂存的文件，拒绝提交`);
  }
  execFileSync("git", ["add", "--", file]);
  // 退出码语义：0＝无变化，1＝有变化，其他＝失败
  const check = spawnSync("git", ["diff", "--cached", "--quiet", "--", file]);
  if (check.error) {
    throw new Error("git diff --cached 执行失败");
  }
  if (check.status === 0) {
    execFileSync("git", ["reset", "-q", "--", file]);
    return "unchanged";
  }
  if (check.status !== 1) {
    throw new Error(`git diff --cached 退出码异常：${check.status}`);
  }
  // 有变化时，暂存清单必须恰好只有目标报告
  const normalized = file.split(path.sep).join("/");
  const staged = listStaged();
  if (staged.length !== 1 || staged[0] !== normalized) {
    throw new Error("暂存清单与目标报告不一致，拒绝提交");
  }
  execFileSync("git", ["commit", "-m", message]);
  if (push) {
    execFileSync("git", ["push", "origin", `HEAD:${branch}`]);
  }
  return "committed";
};

// ---------- 主流程 ----------

const requireEnv = (env, names) => {
  for (const name of names) {
    if (typeof env[name] !== "string" || env[name].length === 0) {
      throw new Error(`缺少必需的环境变量：${name}`);
    }
  }
};

const mockFetchFrom = (fixturePath, recordPath) => {
  const responses = JSON.parse(readFileSync(fixturePath, "utf-8"));
  let index = 0;
  return async (url, init = {}) => {
    if (recordPath) {
      // 只记录安全头信息，绝不记录 Authorization 值
      appendFileSync(
        recordPath,
        `${JSON.stringify({
          url: String(url),
          hasAuthorization: Boolean(init.headers && init.headers.Authorization),
          clientHeader:
            (init.headers && init.headers["X-Excalidraw-MCP-Client"]) || null,
        })}\n`,
      );
    }
    if (index >= responses.length) {
      throw new Error("mock fetch 响应已用尽");
    }
    const r = responses[index++];
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
    });
  };
};

export const main = async (env = process.env) => {
  requireEnv(env, [
    "MCP_URL",
    "MCP_KEY",
    "CHAT_API_URL",
    "CHAT_API_KEY",
    "CHAT_MODEL",
  ]);
  const skipPush = Boolean(env.DAILY_REPORT_SKIP_PUSH);
  if (!skipPush) {
    requireEnv(env, ["REPORT_BRANCH"]);
    if (!BRANCH_PATTERN.test(env.REPORT_BRANCH)) {
      throw new Error("REPORT_BRANCH 格式不合法");
    }
  }

  // 固定时钟仅在 mock 模式可用，避免生产使用伪时间
  let now = new Date();
  if (env.DAILY_REPORT_MOCK_FETCH) {
    if (env.DAILY_REPORT_NOW) {
      const fixed = Date.parse(env.DAILY_REPORT_NOW);
      if (Number.isNaN(fixed)) {
        throw new Error("DAILY_REPORT_NOW 不是有效日期字符串");
      }
      now = new Date(fixed);
    }
  } else if (env.DAILY_REPORT_NOW) {
    throw new Error(
      "DAILY_REPORT_NOW 仅在 mock 模式（DAILY_REPORT_MOCK_FETCH）下可用",
    );
  }

  const fetchImpl = env.DAILY_REPORT_MOCK_FETCH
    ? mockFetchFrom(env.DAILY_REPORT_MOCK_FETCH, env.DAILY_REPORT_MOCK_RECORD)
    : globalThis.fetch;

  // 1. 取数（失败即抛出，不生成不提交不推送）
  const { since, windowEnd } = computeWindow(now);
  const runsResult = await fetchRunsRecent(fetchImpl, env, since);
  const stats = aggregateRuns(runsResult.runs);

  // 2. 模型只写 prose
  const prose = await fetchProse(fetchImpl, env, stats);

  // 3. 生成报告文件
  const date = reportDateInTz(windowEnd);
  const markdown = buildReport({
    date,
    since,
    windowEnd,
    generatedAtText: formatInTz(new Date(runsResult.generatedAt)),
    truncated: runsResult.truncated,
    stats,
    prose,
  });
  const file = path.join("reports", `${date}.md`);
  mkdirSync("reports", { recursive: true });
  writeFileSync(file, markdown, "utf-8");

  // 4. 显式暂存并提交；内容无变化则不创建空提交
  const outcome = commitIfChanged(
    file,
    `Add daily report ${date}`,
    env.REPORT_BRANCH || "",
    { push: !skipPush },
  );
  return { outcome, pushed: outcome === "committed" && !skipPush };
};

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main()
    .then(({ outcome, pushed }) => {
      if (outcome === "unchanged") {
        process.stdout.write("报告无变化，跳过提交\n");
      } else {
        process.stdout.write(
          `${pushed ? "报告已提交并推送" : "已提交，未推送"}\n`,
        );
      }
    })
    .catch((error) => {
      process.stderr.write(`Daily report failed: ${error.message}\n`);
      process.exit(1);
    });
}
