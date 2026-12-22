const endpoint = "/_workspace/canvas";
const request = (name, options = {}) =>
  fetch(endpoint + (name ? "?name=" + encodeURIComponent(name) : ""), {
    ...options,
    cache: "no-store",
    headers: { "X-Canvas-Workspace": "1", ...options.headers },
  });
async function checked(response) {
  if (response.ok || response.status === 304) return response;
  const detail = await response.json().catch(() => ({}));
  throw Object.assign(
    new Error(
      detail.error || "Local file request failed (" + response.status + ").",
    ),
    { status: response.status },
  );
}

export function mountCanvasSync(container, adapter, extension) {
  let name = "",
    tag = "",
    revision = 0,
    saved = 0,
    busy = false,
    applying = false;
  let conflict = false,
    suspended = false,
    closed = false,
    down = false,
    timer;
  const stateKey = "workspace-active-file-v1";
  let remembered = "";
  try {
    remembered = sessionStorage.getItem(stateKey) || "";
  } catch {}
  const ui = document.createElement("div");
  ui.className = "workspace-file-controls";
  const list = document.createElement("select");
  list.setAttribute("aria-label", "Project canvas file");
  const placeholder = new Option("Select a project file…", "");
  list.append(placeholder);
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  ui.append(list);
  const dirty = () => revision !== saved;
  const setStatus = (message) => {
    if (!closed) status.textContent = (name ? name + " — " : "") + message;
  };
  const report = (error) => setStatus(error.message || String(error));
  const ready = () => !down && !adapter.interacting?.();
  const beforeUnload = (event) => {
    if (dirty() || (!name && revision > 0)) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  const remember = () => {
    try {
      sessionStorage.setItem(stateKey, name);
    } catch {}
  };
  function schedule(delay = 650) {
    clearTimeout(timer);
    if (!closed && name && dirty() && !conflict && !suspended)
      timer = setTimeout(flush, delay);
  }
  function change() {
    if (closed || applying || !name) return;
    revision++;
    if (!conflict && !suspended) setStatus("Unsaved changes…");
    schedule();
  }
  async function refresh() {
    const value = list.value;
    const files = await (await checked(await request())).json();
    if (closed) return;
    list.replaceChildren(
      new Option("Select a project file…", ""),
      ...files.map((file) => new Option(file, file)),
    );
    list.value = files.includes(value)
      ? value
      : files.includes(name)
      ? name
      : "";
  }
  function askName() {
    const base = window
      .prompt("Project file name (without " + extension + "):")
      ?.trim();
    return base ? base + extension : null;
  }
  async function write(name, text, match) {
    const response = await checked(
      await request(name, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(match ? { "If-Match": match } : { "If-None-Match": "*" }),
        },
        body: text,
      }),
    );
    return response.headers.get("etag");
  }
  async function apply(response, expected) {
    const text = await response.text();
    if (closed || expected !== revision || !ready()) return false;
    const unlock = adapter.lock?.();
    applying = true;
    try {
      await adapter.apply(text);
      return true;
    } finally {
      applying = false;
      unlock?.();
    }
  }
  async function openFile(next, discard = false) {
    if (!next || busy) return;
    if (
      dirty() &&
      (!discard ||
        !window.confirm(
          "Discard the unsaved browser copy and load the disk version?",
        ))
    ) {
      setStatus(
        "Save a copy first, or use Reload disk to discard browser edits.",
      );
      return;
    }
    busy = true;
    const at = revision;
    try {
      const response = await checked(await request(next));
      // Disconnected scratch edits must also count during an asynchronous open.
      if (at !== revision || !(await apply(response, at))) {
        setStatus("Finish editing and try opening again.");
        return;
      }
      name = next;
      tag = response.headers.get("etag");
      saved = revision;
      conflict = suspended = false;
      list.value = next;
      remember();
      setStatus("Linked to project file.");
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      schedule();
    }
  }
  async function copy() {
    if (busy || !ready()) return;
    const next = askName();
    if (!next) return;
    busy = true;
    const at = revision;
    try {
      const text = await adapter.serialize();
      const nextTag = await write(next, text, "");
      if (closed) return;
      name = next;
      tag = nextTag;
      saved = at;
      conflict = suspended = false;
      remember();
      setStatus(
        dirty()
          ? "Created; newer browser edits are pending."
          : "Created and linked.",
      );
      await refresh();
      list.value = next;
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      schedule();
    }
  }
  async function flush() {
    if (closed || !name || !dirty() || conflict || suspended) return;
    if (busy || !ready()) {
      schedule();
      return;
    }
    busy = true;
    const at = revision;
    try {
      const text = await adapter.serialize();
      if (closed) return;
      if (at !== revision || !ready()) return;
      tag = await write(name, text, tag);
      saved = at;
      setStatus(dirty() ? "Newer changes pending…" : "Saved to disk.");
    } catch (error) {
      if (error.status === 409) {
        conflict = true;
        setStatus(
          "Conflict: disk changed. Browser edits kept. Use Save as new file or Reload disk.",
        );
      } else {
        suspended = true;
        report(error);
        status.textContent += " Use Retry save or Save as new file.";
      }
    } finally {
      busy = false;
      schedule();
    }
  }
  async function poll() {
    if (closed || busy || !name || conflict || dirty() || !ready()) return;
    busy = true;
    const at = revision;
    try {
      const response = await checked(
        await request(name, { headers: { "If-None-Match": tag } }),
      );
      if (
        response.status !== 304 &&
        at === revision &&
        (await apply(response, at))
      ) {
        tag = response.headers.get("etag");
        setStatus("Reloaded a disk edit.");
      }
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      schedule();
    }
  }
  function button(label, action) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.addEventListener("click", () => {
      void action();
    });
    ui.append(el);
  }
  button("Refresh files", () => refresh().catch(report));
  button("Link selected", () => {
    if (
      list.value &&
      list.value !== name &&
      !dirty() &&
      !window.confirm(
        "Replace the current browser canvas with the selected disk file?",
      )
    )
      return;
    return openFile(list.value);
  });
  button("Save as new file", copy);
  button("Reload disk", () => openFile(name, true));
  button("Retry save", () => {
    suspended = false;
    if (conflict)
      setStatus("Conflict remains. Use Save as new file or Reload disk.");
    else schedule(0);
  });
  ui.append(status);
  container.append(ui);
  const pointerDown = (event) => {
    if (!ui.contains(event.target)) down = true;
  };
  const pointerUp = () => {
    down = false;
  };
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", pointerUp, true);
  window.addEventListener("pointercancel", pointerUp, true);
  window.addEventListener("blur", pointerUp);
  window.addEventListener("beforeunload", beforeUnload);
  // Draft edits while disconnected are counted for asynchronous open/create races, but never autosaved.
  const unsubscribe = adapter.subscribe(() => {
    if (name) change();
    else if (!applying) {
      revision++;
      saved = revision;
    }
  });
  const interval = setInterval(poll, 1800);
  setStatus(
    "Not linked. Select an existing file or save the current canvas as a new file.",
  );
  void refresh()
    .then(() => {
      if (
        !closed &&
        remembered &&
        [...list.options].some((o) => o.value === remembered)
      ) {
        list.value = remembered;
        setStatus(
          "Previous file selected. Click Link selected to reconnect when ready.",
        );
      }
    })
    .catch(report);
  return {
    linked: () => Boolean(name) || applying,
    dispose() {
      closed = true;
      unsubscribe?.();
      clearTimeout(timer);
      clearInterval(interval);
      ui.remove();
      window.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("pointerup", pointerUp, true);
      window.removeEventListener("pointercancel", pointerUp, true);
      window.removeEventListener("blur", pointerUp);
      window.removeEventListener("beforeunload", beforeUnload);
    },
  };
}
