// 离线测试：node --test scripts/daily-report.node-test.mjs
// 全部使用 mock fixture 与固定时钟，零真实网络、零真实 MCP/模型调用。
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./daily-report.mjs", import.meta.url));
const FIXED_NOW = "2026-12-19T15:00:00.000Z"; // 北京时间 2026-12-19 23:00
const GEN_AT = "2026-12-19T14:59:00.000Z";
const SENSITIVE = "SENSITIVE_ERROR_DETAIL_MARKER";

const run = (status, body) => ({ status, body });

const okRunsResponse = (runs, truncated = false) =>
  run(200, {
    jsonrpc: "2.0",
    id: 2,
    result: {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: true,
            runs,
            truncated,
            generatedAt: GEN_AT,
          }),
        },
      ],
    },
  });

const HANDSHAKE_OK = [
  run(200, { jsonrpc: "2.0", id: 1, result: {} }),
  run(202, null),
];

const proseResponse = (content = "今日各工具运行平稳。") =>
  run(200, { choices: [{ message: { content } }] });

const makeRepo = () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "daily-report-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "test-bot"], { cwd });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], {
    cwd,
  });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd });
  return cwd;
};

const execReport = (cwd, { fixtures, extraEnv = {} }) => {
  const fixturePath = path.join(cwd, "fixture.json");
  const recordPath = path.join(cwd, "record.jsonl");
  writeFileSync(fixturePath, JSON.stringify(fixtures));
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd,
    encoding: "utf-8",
    env: {
      ...process.env,
      MCP_URL: "https://mcp.invalid/api/mcp",
      MCP_KEY: "test-mcp-key-value",
      CHAT_API_URL: "https://model.invalid/chat",
      CHAT_API_KEY: "test-model-key-value",
      CHAT_MODEL: "test-model",
      REPORT_BRANCH: "main",
      DAILY_REPORT_MOCK_FETCH: fixturePath,
      DAILY_REPORT_MOCK_RECORD: recordPath,
      DAILY_REPORT_NOW: FIXED_NOW,
      DAILY_REPORT_SKIP_PUSH: "1",
      ...extraEnv,
    },
  });
  return { result, recordPath };
};

const gitLogCount = (cwd) =>
  Number(
    execFileSync("git", ["rev-list", "--count", "HEAD"], {
      cwd,
      encoding: "utf-8",
    }).trim(),
  );

const MIXED_RUNS = [
  { ts: "1", tool: "code_run", client: "chat", status: "ok" },
  { ts: "2", tool: "code_run", client: "chat", status: "ok" },
  { ts: "3", tool: "code_run", client: "direct", status: "error" },
  { ts: "4", tool: "board_write", client: "chat", status: "rejected" },
  { ts: "5", tool: "board_write", client: "github-actions", status: "ok" },
];

test("聚合 ok/error/rejected 并按 tool 与 client 统计", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse(MIXED_RUNS), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  const report = readFileSync(
    path.join(cwd, "reports", "2026-12-19.md"),
    "utf-8",
  );
  assert.match(report, /- 合计：total 5 \/ ok 3 \/ error 1 \/ rejected 1/);
  assert.match(report, /\| board_write \| 2 \| 1 \| 0 \| 1 \|/);
  assert.match(report, /\| code_run \| 3 \| 2 \| 1 \| 0 \|/);
  assert.match(report, /\| chat \| 3 \| 2 \| 0 \| 1 \|/);
  assert.match(report, /\| direct \| 1 \| 0 \| 1 \| 0 \|/);
  assert.match(report, /\| github-actions \| 1 \| 1 \| 0 \| 0 \|/);
});

test("空记录仍生成报告且合计为 0", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  const report = readFileSync(
    path.join(cwd, "reports", "2026-12-19.md"),
    "utf-8",
  );
  assert.match(report, /- 合计：total 0 \/ ok 0 \/ error 0 \/ rejected 0/);
});

test("truncated: true 醒目标注统计不完整", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([], true), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  const report = readFileSync(
    path.join(cwd, "reports", "2026-12-19.md"),
    "utf-8",
  );
  assert.match(report, /统计不完整/);
});

test("JSON-RPC 错误只报固定类型与数字 code，不泄露错误详情", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [
      run(200, {
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32600, message: SENSITIVE },
      }),
    ],
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JSON-RPC 错误（code: -32600）/);
  assert.ok(!result.stderr.includes(SENSITIVE));
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("tools/call 返回 isError 时不生成不提交", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [
      ...HANDSHAKE_OK,
      run(200, {
        jsonrpc: "2.0",
        id: 2,
        result: { isError: true, content: [{ type: "text", text: "x" }] },
      }),
    ],
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("MCP HTTP 502 时不生成不提交", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, { fixtures: [run(502, null)] });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("未知 status 拒绝静默归类，非零退出", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [
      ...HANDSHAKE_OK,
      okRunsResponse([
        { ts: "1", tool: "code_run", client: "chat", status: "weird" },
      ]),
      proseResponse(),
    ],
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("generatedAt 非法日期字符串时非零退出", () => {
  const cwd = makeRepo();
  const bad = {
    ok: true,
    runs: [],
    truncated: false,
    generatedAt: "not-a-date",
  };
  const { result } = execReport(cwd, {
    fixtures: [
      ...HANDSHAKE_OK,
      run(200, {
        jsonrpc: "2.0",
        id: 2,
        result: { content: [{ type: "text", text: JSON.stringify(bad) }] },
      }),
      proseResponse(),
    ],
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("模型 HTTP 500 时不生成不提交", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), run(500, null)],
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(path.join(cwd, "reports")), false);
  assert.equal(gitLogCount(cwd), 1);
});

test("MCP 客户端头：三次 MCP 请求均带 github-actions，模型请求不带", () => {
  const cwd = makeRepo();
  const { result, recordPath } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(recordPath, "utf-8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(lines.length, 4);
  assert.deepEqual(
    lines.map((l) => l.clientHeader),
    ["github-actions", "github-actions", "github-actions", null],
  );
  assert.ok(lines.every((l) => l.hasAuthorization));
});

test("skip-push 输出不得声称已推送", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /已提交，未推送/);
  assert.ok(!result.stdout.includes("已提交并推送"));
});

test("固定时钟下重复运行无空提交", () => {
  const cwd = makeRepo();
  const fixtures = [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()];
  const first = execReport(cwd, { fixtures });
  assert.equal(first.result.status, 0, first.result.stderr);
  assert.equal(gitLogCount(cwd), 2);
  const second = execReport(cwd, { fixtures });
  assert.equal(second.result.status, 0, second.result.stderr);
  assert.match(second.result.stdout, /报告无变化，跳过提交/);
  assert.equal(gitLogCount(cwd), 2, "不得产生空提交");
  const show = execFileSync(
    "git",
    ["show", "--name-only", "--format=", "HEAD"],
    { cwd, encoding: "utf-8" },
  );
  assert.deepEqual(show.trim().split("\n"), ["reports/2026-12-19.md"]);
});

test("预先存在其他 staged 文件时拒绝提交", () => {
  const cwd = makeRepo();
  writeFileSync(path.join(cwd, "stray.txt"), "x");
  execFileSync("git", ["add", "--", "stray.txt"], { cwd });
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()],
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /预先暂存的文件，拒绝提交/);
  assert.equal(gitLogCount(cwd), 1, "stray.txt 与报告均不得被提交");
  const staged = execFileSync("git", ["diff", "--cached", "--name-only"], {
    cwd,
    encoding: "utf-8",
  });
  assert.deepEqual(staged.trim().split("\n"), ["stray.txt"]);
});

test("报告含窗口字段、Asia/Shanghai generatedAt 与非自然日说明", () => {
  const cwd = makeRepo();
  const { result } = execReport(cwd, {
    fixtures: [...HANDSHAKE_OK, okRunsResponse([]), proseResponse()],
  });
  assert.equal(result.status, 0, result.stderr);
  const report = readFileSync(
    path.join(cwd, "reports", "2026-12-19.md"),
    "utf-8",
  );
  assert.match(report, /统计窗口：自 .+ 至 .+（Asia\/Shanghai）/);
  assert.match(report, /generatedAt）：.+（Asia\/Shanghai）/);
  assert.match(report, /并非自然日全量/);
  assert.ok(
    !report.includes(GEN_AT),
    "generatedAt 应展示为 Asia/Shanghai 格式而非原始 ISO",
  );
});
