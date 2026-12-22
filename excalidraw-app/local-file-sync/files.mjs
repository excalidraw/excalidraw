import { execFile } from "node:child_process";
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
import { promisify } from "node:util";

const limit = 25 * 1024 * 1024;
const extension = ".excalidraw";
const queues = new Map();
const exec = promisify(execFile);
const windows = process.platform === "win32";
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
    if (opened.size > limit) throw fail(413, "Canvas exceeds 25 MiB.");
    const buffer = Buffer.alloc(opened.size);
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
      permissions: { mode: after.mode, uid: after.uid, gid: after.gid },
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
// Windows chmod does not set a DACL. Create the staging file with a protected
// current-user ACL from its first byte, then use ReplaceFile (via .NET) so the
// existing destination DACL is preserved. A metadata merge failure fails the save.
const privateWindowsFile = String.raw`
$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$security = [Security.AccessControl.FileSecurity]::new()
$security.SetAccessRuleProtection($true, $false)
$security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
$file = [IO.FileStream]::new($env:EXCALIDRAW_STAGE, 'CreateNew', 'Write', 'None', 4096, 'None', $security)
$file.Dispose()
`;
const replaceWindowsFile = String.raw`
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.SecurityIdentifier]
$temp = [IO.File]::GetAccessControl($env:EXCALIDRAW_STAGE)
$dest = [IO.File]::GetAccessControl($env:EXCALIDRAW_DEST)
$owner = $dest.GetOwner($identity)
$group = $dest.GetGroup($identity)
if ($temp.GetOwner($identity) -ne $owner -or $temp.GetGroup($identity) -ne $group) {
  if ($temp.GetOwner($identity) -ne $owner) { $temp.SetOwner($owner) }
  if ($temp.GetGroup($identity) -ne $group) { $temp.SetGroup($group) }
  [IO.File]::SetAccessControl($env:EXCALIDRAW_STAGE, $temp)
}
# Recheck the content after PowerShell startup and permission handling, just
# before replacing. Read only the expected byte count plus a growth probe.
$length = [int]$env:EXCALIDRAW_SIZE
$inputFile = [IO.File]::Open($env:EXCALIDRAW_DEST, 'Open', 'Read', 'ReadWrite, Delete')
try {
  if ($inputFile.Length -ne $length) { exit 3 }
  $reader = [IO.BinaryReader]::new($inputFile)
  $bytes = $reader.ReadBytes($length)
  if ($bytes.Length -ne $length -or $inputFile.ReadByte() -ne -1) { exit 3 }
  $sha = [Security.Cryptography.SHA256]::Create()
  try { $hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
  if ($hash -ne $env:EXCALIDRAW_REVISION) { exit 3 }
} finally { $inputFile.Dispose() }
[IO.File]::Replace($env:EXCALIDRAW_STAGE, $env:EXCALIDRAW_DEST, [NullString]::Value, $false)
`;
async function windowsFileCommand(command, temp, file = "", previous) {
  const shell = join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  try {
    await exec(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(command, "utf16le").toString("base64"),
      ],
      {
        windowsHide: true,
        env: {
          ...process.env,
          EXCALIDRAW_STAGE: temp,
          EXCALIDRAW_DEST: file,
          EXCALIDRAW_SIZE: String(previous?.bytes.length ?? 0),
          EXCALIDRAW_REVISION: previous?.tag.slice(1, -1) ?? "",
        },
      },
    );
  } catch (error) {
    if (error.code === 3)
      throw fail(409, "Disk changed; your browser copy was not written.");
    console.error("Windows canvas permissions:", error.stderr || error.code);
    throw fail(
      423,
      "Could not safely write the canvas with its Windows permissions.",
    );
  }
}
async function linuxAcl(file) {
  try {
    const { stdout } = await exec("getfacl", ["-c", "-n", "-E", "--", file]);
    return stdout.trim().split(/\r?\n/).join(",");
  } catch {
    throw fail(423, "Install the Linux acl tools (getfacl and setfacl) to preserve canvas permissions.");
  }
}
async function preserveLinuxPermissions(fd, temp, file, previous) {
  const { mode, uid, gid } = previous.permissions;
  const acl = await linuxAcl(file);
  const staging = await fd.stat();
  if (staging.uid !== uid || staging.gid !== gid) await fd.chown(uid, gid);
  await fd.chmod(mode & 0o7777);
  try {
    // Replace, rather than augment, entries inherited from the parent.
    await exec("setfacl", ["--no-mask", "--set=" + acl, "--", temp]);
  } catch {
    throw fail(423, "Could not preserve the canvas access ACL with setfacl.");
  }
  await fd.sync();
  const latest = await current(file);
  if (!latest || latest.tag !== previous.tag || latest.permissions.mode !== mode ||
      latest.permissions.uid !== uid || latest.permissions.gid !== gid || await linuxAcl(file) !== acl) {
    throw fail(409, "Disk contents or permissions changed; your browser copy was not written.");
  }
}
async function save(dir, file, body, match, create) {
  if (!windows && process.platform !== "linux") {
    throw fail(501, "Safe canvas writes are implemented for Windows and Linux only.");
  }
  const temp = join(dir, ".sync-" + randomUUID() + ".tmp");
  let ownsTemp = false;
  try {
    if (windows) {
      await windowsFileCommand(privateWindowsFile, temp);
      ownsTemp = true;
    }
    let fd = await open(temp, windows ? "r+" : "wx", 0o600);
    ownsTemp = true;
    try {
      await fd.writeFile(body);
      await fd.sync();
      if (windows) {
        await fd.close();
        fd = undefined;
      }
      await serial(file, async () => {
        await directory(dir);
        if (create) {
          // Link is an atomic create-if-absent on the local NTFS volume.
          try {
            await link(temp, file);
          } catch (e) {
            if (e.code === "EEXIST")
              throw fail(409, "That file already exists.");
            throw e;
          }
        } else {
          const previous = await current(file);
          if (!previous || previous.tag !== match)
            throw fail(409, "Disk changed; your browser copy was not written.");
          if (windows) {
            await windowsFileCommand(replaceWindowsFile, temp, file, previous);
          } else {
            await preserveLinuxPermissions(fd, temp, file, previous);
            await rename(temp, file);
          }
        }
      });
    } finally {
      await fd?.close();
    }
  } finally {
    if (ownsTemp)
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
