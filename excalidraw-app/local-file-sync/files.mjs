import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  realpath,
  readdir,
  open,
  link,
  rename,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";

const limit = 25 * 1024 * 1024;
const extension = ".excalidraw";
const queues = new Map();
const fail = (status, message) => Object.assign(new Error(message), { status });

function validName(name, ext) {
  if (!name.endsWith(ext)) return false;
  const stem = name.slice(0, -ext.length);
  return (
    /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,79}$/.test(stem) &&
    !stem.endsWith(" ") &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem)
  );
}
async function directory(configuredDir) {
  const info = await lstat(configuredDir);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (await realpath(configuredDir)) !== configuredDir
  ) {
    throw fail(403, "Canvas storage must be a real project-local directory.");
  }
  return configuredDir;
}
async function current(file) {
  let info;
  try {
    info = await lstat(file);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)
    throw fail(403, "Canvas must be a regular file without links.");
  if (info.size > limit) throw fail(413, "Canvas exceeds 25 MiB.");
  const fd = await open(file, "r");
  try {
    const opened = await fd.stat();
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.ino !== info.ino ||
      opened.dev !== info.dev
    ) {
      throw fail(409, "Canvas changed during read; retry.");
    }
    const buffer = Buffer.alloc(opened.size + 1);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    const after = await fd.stat();
    if (
      bytesRead !== opened.size ||
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs
    ) {
      throw fail(409, "Canvas changed during read; retry.");
    }
    const bytes = buffer.subarray(0, bytesRead);
    return {
      bytes,
      tag: '"' + createHash("sha256").update(bytes).digest("hex") + '"',
    };
  } finally {
    await fd.close();
  }
}
function validate(bytes) {
  let data;
  try {
    data = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw fail(422, "Canvas must contain valid JSON.");
  }
  const object = (item) =>
    item && typeof item === "object" && !Array.isArray(item);
  const valid =
    data?.type === "excalidraw" &&
    data.version === 2 &&
    Array.isArray(data.elements) &&
    object(data.appState) &&
    object(data.files);
  if (!valid) throw fail(422, "Not a supported Excalidraw canvas file.");
}
async function readBody(req) {
  const len = Number(req.headers["content-length"]);
  if (len > limit) {
    req.resume();
    throw fail(413, "Canvas exceeds 25 MiB.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw fail(413, "Canvas exceeds 25 MiB.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
async function serial(file, task) {
  const key = file.toLowerCase();
  const previous = queues.get(key) ?? Promise.resolve();
  const result = previous.then(task, task);
  queues.set(key, result);
  try {
    return await result;
  } finally {
    if (queues.get(key) === result) queues.delete(key);
  }
}
async function save(dir, file, body, match, create) {
  const temp = join(dir, ".sync-" + randomUUID() + ".tmp");
  const fd = await open(temp, "wx");
  try {
    try {
      await fd.writeFile(body);
      await fd.sync();
    } finally {
      await fd.close();
    }
    await serial(file, async () => {
      await directory(dir);
      if (create) {
        // Link is an atomic create-if-absent on the local NTFS volume.
        try {
          await link(temp, file);
        } catch (e) {
          if (e.code === "EEXIST") throw fail(409, "That file already exists.");
          throw e;
        }
        await unlink(temp);
      } else {
        const previous = await current(file);
        if (!previous || previous.tag !== match)
          throw fail(409, "Disk changed; your browser copy was not written.");
        await rename(temp, file);
      }
    });
  } finally {
    await unlink(temp).catch((e) => {
      if (e.code !== "ENOENT")
        console.error("Temporary canvas cleanup:", e.message);
    });
  }
}

export async function canvasApi(req, res, app, url, storage) {
  try {
    // Custom non-simple header rejects subresource loads/forms; no CORS grants.
    if (
      req.headers["x-canvas-workspace"] !== "1" ||
      (req.headers.origin &&
        req.headers.origin !== "http://127.0.0.1:" + app.port) ||
      (req.headers["sec-fetch-site"] &&
        req.headers["sec-fetch-site"] !== "same-origin")
    ) {
      throw fail(403, "Use the matching local canvas app.");
    }
    res.setHeader("Cache-Control", "no-store");
    const dir = await directory(resolve(storage));
    const ext = extension;
    const name = url.searchParams.get("name");
    if (req.method === "GET" && name === null) {
      const entries = await readdir(dir, { withFileTypes: true });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          entries
            .filter((e) => e.isFile() && validName(e.name, ext))
            .map((e) => e.name)
            .sort(),
        ),
      );
      return;
    }
    if (!name || !validName(name, ext))
      throw fail(
        400,
        "Use 1–80 letters, digits, spaces, underscores or hyphens and the matching extension.",
      );
    const file = join(dir, name);
    if (req.method === "GET" || req.method === "HEAD") {
      const item = await serial(file, () => current(file));
      if (!item) throw fail(404, "Canvas file no longer exists.");
      res.setHeader("ETag", item.tag);
      if (req.headers["if-none-match"] === item.tag) {
        res.writeHead(304);
        res.end();
        return;
      }
      validate(item.bytes);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": item.bytes.length,
      });
      res.end(req.method === "GET" ? item.bytes : undefined);
      return;
    }
    if (req.method !== "PUT") throw fail(405, "Method not allowed.");
    if (req.headers["content-type"] !== "application/json")
      throw fail(415, "Canvas body must be JSON.");
    const create = req.headers["if-none-match"] === "*";
    const match = req.headers["if-match"];
    if (create === Boolean(match) || (match && !/^"[0-9a-f]{64}"$/.test(match)))
      throw fail(428, "Canvas revision precondition required.");
    const body = await readBody(req);
    validate(body);
    await save(dir, file, body, match, create);
    res.writeHead(create ? 201 : 204, {
      ETag: '"' + createHash("sha256").update(body).digest("hex") + '"',
    });
    res.end();
  } catch (e) {
    if (!e.status) console.error("Canvas storage:", e);
    const status =
      e.status || (["EPERM", "EBUSY", "EACCES"].includes(e.code) ? 423 : 500);
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      req.method === "HEAD"
        ? undefined
        : JSON.stringify({
            error: e.status
              ? e.message
              : status === 423
              ? "Canvas file is locked; retry."
              : "Local canvas storage error.",
          }),
    );
  }
}
