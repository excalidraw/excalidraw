/* global GPUBufferUsage, GPUTextureUsage */
// @ts-nocheck
// Draws the scene with WebGPU, from the records gpu.blood makes. One pipeline, one buffer, back to front.
const WGSL = /* wgsl */ `
struct Camera { origin: vec2f, scale: f32, atlas: f32, size: vec2f, moving: f32, dpr: f32, shift: vec2f, pads: vec2f }
struct Record { a: vec4u, b: vec4u }
struct Row { place: vec4f, clip: vec4f, hole: vec4f, more: vec4f }
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var<storage, read> records: array<Record>;
@group(0) @binding(2) var<storage, read> rows: array<Row>;
@group(0) @binding(3) var atlas: texture_2d<f32>;
@group(0) @binding(4) var smooth_: sampler;

struct Varying {
  @builtin(position) at: vec4f,
  @location(0) @interpolate(flat) color: vec4f,
  @location(1) @interpolate(flat) a: vec4f,
  @location(2) @interpolate(flat) b: vec4f,
  @location(3) uv: vec2f,
  @location(4) @interpolate(flat) kind: u32,
  @location(5) @interpolate(flat) row: u32,
  // Of a line the normals of the cuts at both ends, or nothing. Of a piece of a shape the point it was turned around, and the
  // turn.
  @location(6) @interpolate(flat) more: vec4f,
  @location(7) @interpolate(flat) record: u32,
}

// The last one is a cosine and a sine.
fn turn(at: vec2f, around: vec2f, by: vec2f) -> vec2f {
  let d = at - around;
  return around + vec2f(d.x * by.x - d.y * by.y, d.x * by.y + d.y * by.x);
}

fn normal(code: u32) -> vec2f {
  let a = f32(code - 1u) / 65534.0 * 6.283185307;
  return select(vec2f(0.0), vec2f(cos(a), sin(a)), code != 0u);
}

@vertex fn vs(@builtin(vertex_index) corner: u32, @builtin(instance_index) i: u32) -> Varying {
  let r = records[i];
  let kind = r.b.w & 3u;
  let own = (r.b.w & 7u) == 7u;
  let ix = r.b.w >> 4u;
  var row = rows[ix].place;
  let flags = u32(rows[ix].more.y);
  // One of those that move together.
  if ((flags & 16u) != 0u) { row += vec4f(cam.shift, 0.0, 0.0); }
  let u = vec2f(f32((0x32u >> corner) & 1u), f32((0x2cu >> corner) & 1u));
  let s = cam.scale;
  // Today's editor keeps each element on a canvas of its own and puts that on whole pixels, but not while zooming.
  var shift = vec2f(0.0);
  if ((flags & 4u) != 0u && cam.moving == 0.0) {
    let corner = (row.xy + rows[ix].more.zw) * s + cam.origin;
    shift = floor(corner + 0.5) - corner;
    if ((flags & 8u) != 0u) {
      // A label goes with its container.
      let to = rows[ix].hole.xy;
      shift = floor((row.xy + to) * s + cam.origin + 0.5) + floor((rows[ix].more.zw - to) * s + 0.500001) - corner;
    }
  }
  let color = unpack4x8unorm(r.b.z);
  var o: Varying;
  o.kind = r.b.w & 15u;
  o.record = i;
  o.row = select(0xffffffffu, ix, (flags & 3u) != 0u);
  o.color = vec4f(color.rgb * color.a, color.a);
  var p = vec2f(0.0);
  // Records lie as they did at the angle they were made for. Left alone when that is the one the element has.
  let by = row.zw;
  let turned = row.z != 1.0 || row.w != 0.0;
  let around = (row.xy + rows[ix].more.zw) * s + cam.origin;
  if (kind == 0u) {
    var a = (bitcast<vec2f>(r.a.xy) + row.xy) * s + cam.origin + shift;
    var b = (bitcast<vec2f>(r.a.zw) + row.xy) * s + cam.origin + shift;
    o.more = vec4f(normal(r.b.y & 0xffffu), normal(r.b.y >> 16u));
    if (turned) {
      a = turn(a, around, by);
      b = turn(b, around, by);
      o.more = vec4f(turn(o.more.xy, vec2f(0.0), by), turn(o.more.zw, vec2f(0.0), by));
    }
    let hw = bitcast<f32>(r.b.x) * s;
    // Thinner than a pixel: as wide as one, and as much paler.
    let w = max(hw, 0.5);
    o.color *= min(hw * 2.0, 1.0);
    let d = b - a;
    let l = length(d);
    let x = select(vec2f(1.0, 0.0), d / max(l, 1e-6), l > 1e-6);
    let e = w + 1.0;
    p = (a + b) * 0.5 + x * (u.x * 2.0 - 1.0) * (l * 0.5 + e) + vec2f(-x.y, x.x) * (u.y * 2.0 - 1.0) * e;
    o.a = vec4f(a, b);
    o.b = vec4f(w, hw, l, 0.0);
  } else if (kind == 1u) {
    let at = row.xy * s + cam.origin + shift;
    let y = bitcast<vec2f>(r.a.xy) * s + at.y;
    let left = bitcast<vec2f>(r.a.zw) * s + at.x;
    let right = bitcast<vec2f>(r.b.xy) * s + at.x;
    // All pixels that it has a part of: along its sides, or a box when it is so low that they would lead far away. Half a pixel
    // reaches their middles, and a GPU may move a corner by a sixteenth.
    let e = 0.6;
    let h = y.y - y.x;
    let along = h > 2.0;
    let ml = select(0.0, (left.y - left.x) / h, along);
    let mr = select(0.0, (right.y - right.x) / h, along);
    let t = select(-e, h + e, u.y > 0.5);
    let xl = select(min(left.x, left.y), left.x + ml * t, along) - e * (1.0 + abs(ml));
    let xr = select(max(right.x, right.y), right.x + mr * t, along) + e * (1.0 + abs(mr));
    p = vec2f(select(min(xl, xr), max(xl, xr), u.x > 0.5), y.x + t);
    o.more = vec4f(0.0, 0.0, 1.0, 0.0);
    if (turned) {
      p = turn(p, around, by);
      o.more = vec4f(around, by);
    }
    o.a = vec4f(at, 0.0, 0.0);
    // Half the width of what is smoothed: of a pixel. Zoomed out since the records were made it is less, for then more pieces
    // can be in a pixel than are listed.
    o.b = vec4f(min(0.5, s * 8.0 / f32(flags >> 6u)), 0.0, 0.0, 0.0);
  } else if (kind == 2u) {
    // A list for the one before it.
  } else if (own) {
    // An image with its own texture. One pixel more on each side, for smooth edges.
    let corner = bitcast<vec2f>(r.a.xy);
    let size = bitcast<vec2f>(r.a.zw);
    let at = corner + mix(vec2f(-1.0 / s), size + 1.0 / s, u);
    p = (row.xy + at) * s + cam.origin;
    if (turned) {
      p = turn(p, around, by);
    } else {
      // Starts at a whole pixel.
      let first = (row.xy + corner) * s + cam.origin;
      p += floor(first + 0.5) - first;
    }
    o.uv = at - corner;
    o.a = vec4f(size, rows[ix].hole.x, s);
    o.b = vec4f(unpack2x16unorm(r.b.x), unpack2x16unorm(r.b.y));
  } else {
    let made = bitcast<f32>(r.b.y);
    let ratio = s / made;
    let off = vec2f(f32(r.a.z & 0xffffu), f32(r.a.z >> 16u)) - 32768.0;
    let size = vec2f(f32(r.a.w & 0xffffu), f32(r.a.w >> 16u));
    let uv = vec2f(f32(r.b.x & 0xffffu), f32(r.b.x >> 16u));
    let same = abs(ratio - 1.0) < 1e-4;
    let pen = (bitcast<vec2f>(r.a.xy) + row.xy) * s + cam.origin;
    if ((r.b.w & 11u) == 11u) {
      // The sign of a link. It stays upright, and its middle turns with the element. A frame doesn't cut it off.
      o.row = 0xffffffffu;
      // As large at every zoom above 100%, and as far from the corner of the element: 8 to the right and up. Also during a zoom.
      let unit = min(cam.dpr / s, 1.0);
      let was = min(cam.dpr / made, 1.0);
      let now = size * ratio * (unit / was);
      var first = pen + (size * ratio - now) * 0.5 + turn(vec2f(8.0, -8.0) * (unit - was) * s, vec2f(0.0), off / 32767.0);
      if (turned) {
        let middle = first + now * 0.5;
        first += turn(middle, around, by) - middle;
      }
      p = select(first, floor(first + 0.5), same) + u * now;
    } else {
      p = select(pen + shift, floor(pen + shift + 0.5), same && !turned) + (off + u * size) * ratio;
      if (turned) { p = turn(p, around, by); }
    }
    // Nothing of what is next to it in the atlas.
    o.b = vec4f(uv + 0.5, uv + size - 0.5) / cam.atlas;
    o.uv = (uv + u * size) / cam.atlas;
  }
  o.at = vec4f(p.x / cam.size.x * 2.0 - 1.0, 1.0 - p.y / cam.size.y * 2.0, 0.0, 1.0);
  return o;
}

// Along a line from u to v, the mean of how much of a pixel between 0 and 1 is to the left of it.
fn mean(u: f32, v: f32) -> f32 {
  let low = min(u, v);
  let high = max(u, v);
  if (low >= 1.0) { return 1.0; }
  if (high - low < 1e-3) { return clamp(low, 0.0, 1.0); }
  let a = clamp(vec2f(low, high), vec2f(0.0), vec2f(1.0));
  return ((a.y * a.y - a.x * a.x) * 0.5 + max(high - 1.0, 0.0)) / (high - low);
}

// How much of the square around q a piece of a shape covers. Its sides are 2 * h long.
fn piece(r: Record, q: vec2f, h: f32) -> f32 {
  let y = bitcast<vec2f>(r.a.xy) * cam.scale;
  let top = max(y.x, q.y - h);
  let bottom = min(y.y, q.y + h);
  if (bottom <= top) { return 0.0; }
  let t = (vec2f(top, bottom) - y.x) / (y.y - y.x);
  let left = (bitcast<vec2f>(r.a.zw) * cam.scale - q.x) * 0.5 / h + 0.5;
  let right = (bitcast<vec2f>(r.b.xy) * cam.scale - q.x) * 0.5 / h + 0.5;
  let l = mix(left.xx, left.yy, t);
  let r_ = mix(right.xx, right.yy, t);
  return max(mean(r_.x, r_.y) - mean(l.x, l.y), 0.0) * (bottom - top) * 0.5 / h;
}

// How much of a square all pieces of a shape cover that are in it. The first of them paints it, the others don't.
fn shape(record: u32, q: vec2f, h: f32) -> f32 {
  var c = piece(records[record], q, h);
  // Nothing else is in a square it covers.
  var more = c < 0.999 && (records[record].b.w & 4u) != 0u;
  var list = record;
  while (more) {
    list += 1u;
    let near = records[list];
    for (var k = 0u; k < 14u; k++) {
      let two = select(near.b[(k >> 1u) & 3u], near.a[(k >> 1u) & 3u], k < 8u);
      let away = i32(two << (16u - 16u * (k & 1u))) >> 16u;
      if (away == 0) { break; }
      let part = piece(records[u32(i32(record) + away)], q, h);
      c = select(c + part, -100.0, part > 0.0 && away < 0);
    }
    more = c >= 0.0 && (near.b.w & 4u) != 0u;
  }
  return clamp(c, 0.0, 1.0);
}

@fragment fn fs(v: Varying) -> @location(0) vec4f {
  let p = v.at.xy;
  let kind = v.kind & 3u;
  var c = 1.0;
  var color = v.color;
  if (kind == 0u) {
    let d = v.a.zw - v.a.xy;
    let q = p - v.a.xy;
    let start = any(v.more.xy != vec2f(0.0));
    let end = any(v.more.zw != vec2f(0.0));
    if (v.b.y < 0.5) {
      let x = select(vec2f(1.0, 0.0), d / max(v.b.z, 1e-6), v.b.z > 1e-6);
      let t = dot(q, x);
      c = clamp(1.0 - abs(q.y * x.x - q.x * x.y), 0.0, 1.0)
        * max(select(clamp(0.5 + v.b.y + t, 0.0, 1.0), 1.0, start) + select(clamp(0.5 + v.b.y + v.b.z - t, 0.0, 1.0), 1.0, end) - 1.0, 0.0);
    } else {
      let t = clamp(dot(q, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
      c = clamp(0.5 + v.b.x - length(q - d * t), 0.0, 1.0);
    }
    if ((start && dot(q, v.more.xy) < 0.0) || (end && dot(p - v.a.zw, v.more.zw) >= 0.0)) { c = 0.0; }
  } else if (kind == 1u) {
    // Turned back, to where the pieces were cut.
    let q = select(p, turn(p, v.more.xy, vec2f(v.more.z, -v.more.w)), v.more.z != 1.0 || v.more.w != 0.0) - v.a.xy;
    c = shape(v.record, q, v.b.x);
  }
  let own = (v.kind & 7u) == 7u;
  let share = clamp(v.uv / v.a.xy, vec2f(0.0), vec2f(1.0));
  let texels = abs(v.b.zw - v.b.xy) * vec2f(textureDimensions(atlas, 0)) / max(v.a.xy * v.a.w, vec2f(1e-6));
  let near = select(v.uv, clamp(v.uv, v.b.xy, v.b.zw), kind == 3u);
  let texel = textureSampleLevel(atlas, smooth_, select(near, mix(v.b.xy, v.b.zw, share), own), select(0.0, max(log2(max(texels.x, texels.y)), 0.0), own));
  if (kind == 3u) { color = texel * v.color.a; }
  if (own) {
    let q = abs(v.uv - v.a.xy * 0.5) - v.a.xy * 0.5 + v.a.z;
    c = clamp(0.5 - (length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - v.a.z) * v.a.w, 0.0, 1.0);
  }
  if (v.row != 0xffffffffu) {
    let row = rows[v.row];
    let flags = u32(row.more.y);
    let o = cam.origin.xyxy;
    if ((flags & 1u) != 0u) {
      let b = (row.clip + select(vec4f(0.0), cam.shift.xyxy, (flags & 32u) != 0u)) * cam.scale + o;
      let rad = select(row.more.x * cam.scale, -row.more.x, row.more.x < 0.0);
      let q = abs(p - (b.xy + b.zw) * 0.5) - (b.zw - b.xy) * 0.5 + rad;
      c *= clamp(0.5 - (length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - rad), 0.0, 1.0);
    }
    if ((flags & 2u) != 0u) {
      let b = (row.hole + select(vec4f(0.0), cam.shift.xyxy, (flags & 16u) != 0u)) * cam.scale + o;
      if (all(p >= b.xy) && all(p < b.zw)) { c = 0.0; }
    }
  }
  return color * c;
}`;

// As strokeGrid in staticScene.ts: lines one CSS pixel wide, the bold ones solid, the others dashed and left out when too close.
const GRID = /* wgsl */ `
struct Grid { origin: vec2f, scale: f32, size: f32, step: f32, dpr: f32, pad: vec2f, regular: vec4f, bold: vec4f }
@group(0) @binding(0) var<uniform> g: Grid;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
// 0: no line here, 1: a regular one, 2: a bold one.
fn line(at: f32, origin: f32, along: f32, along_origin: f32) -> f32 {
  let gap = g.size * g.scale;
  let k = round((at - origin) / gap);
  let bold = g.step > 1.0 && abs(k - g.step * round(k / g.step)) < 0.5;
  if (!bold && gap / g.dpr < 10.0) { return 0.0; }
  let w = max(round(min(g.dpr, select(1.0, 4.0, bold) * g.scale)), 1.0);
  let odd = select(0.0, 0.5, u32(w) % 2u == 1u);
  let middle = round(origin + k * gap - odd) + odd;
  if (abs(at - middle) >= w * 0.5) { return 0.0; }
  if (bold) { return 2.0; }
  let start = along_origin - gap * floor(along_origin / gap);
  let phase = (along - start) + 6.0 * g.dpr * 1000.0 + 2.0 * gap;
  return select(0.0, 1.0, phase - 6.0 * g.dpr * floor(phase / (6.0 * g.dpr)) < 3.0 * g.dpr);
}
@fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let x = line(at.x, g.origin.x, at.y, g.origin.y);
  let y = line(at.y, g.origin.y, at.x, g.origin.x);
  if (y > 0.0) { return select(g.regular, g.bold, y > 1.5); }
  if (x > 0.0) { return select(g.regular, g.bold, x > 1.5); }
  discard;
  return vec4f(0.0);
}`;

const HALF = /* wgsl */ `
@group(0) @binding(0) var from_: texture_2d<f32>;
@group(0) @binding(1) var smooth_: sampler;
struct V { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let u = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(u.x * 2.0 - 1.0, 1.0 - u.y * 2.0, 0.0, 1.0), u);
}
@fragment fn fs(v: V) -> @location(0) vec4f { return textureSampleLevel(from_, smooth_, v.uv, 0.0); }`;

const PLAN = 16;
const REC = 32;
const ROW = 64;

export class SceneGpu {
  /** Null when there is no WebGPU, or only one made of software and `any` is false. */
  static async findAdapter({ navigator }, any = false) {
    const adapter = await navigator.gpu
      ?.requestAdapter({ powerPreference: "high-performance" })
      .catch(() => null);
    // it was on the adapter itself in older browsers
    const isSoftware =
      adapter?.info?.isFallbackAdapter ?? adapter?.isFallbackAdapter;
    return adapter && (any || !isSoftware) ? adapter : null;
  }

  /** Fails when the browser can't make the pipeline, so that nothing is shown of it. */
  static async open(canvas, core, adapter) {
    const most = Math.min(adapter.limits.maxStorageBufferBindingSize, 1 << 30);
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxStorageBufferBindingSize: most,
        maxBufferSize:
          Math.max(most, 1 << 28) <= adapter.limits.maxBufferSize
            ? Math.max(most, 1 << 28)
            : adapter.limits.maxBufferSize,
      },
    });
    const { gpu } = canvas.ownerDocument.defaultView.navigator;
    const format = gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: WGSL });
    const over = {
      operation: "add",
      srcFactor: "one",
      dstFactor: "one-minus-src-alpha",
    };
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: {
        module,
        entryPoint: "fs",
        targets: [{ format, blend: { color: over, alpha: over } }],
      },
    });
    return new SceneGpu(canvas, core, device, format, pipeline);
  }

  constructor(canvas, core, device, format, pipeline) {
    this.canvas = canvas;
    this.core = core;
    this.device = device;
    this.context = canvas.getContext("webgpu");
    this.format = format;
    this.context.configure({ device, format, alphaMode: "premultiplied" });
    this.pipeline = pipeline;
    this.camera = device.createBuffer({
      size: 48,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
    });
    this.records = null;
    this.rows = null;
    this.atlas = null;
    this.group = null;
    this.images = [];
    /** How far the elements of the module's group are from their rows. */
    this.shift = [0, 0];
    this.groups = new Map();
    this.head = core.alloc(PLAN * 4);
    this.stats = { plan: 0, upload: 0, made: 0 };
  }

  /** Copies words out of the module's own tables and gives where they are, until the next call. */
  read(what, from, words) {
    const at = this.core.room(words * 4);
    this.core.x.rd_copy(this.core.h, what, from, at, words);
    return at;
  }

  /** The same as numbers. */
  words(what, words) {
    const at = this.read(what, 0, words);
    // only now, for the memory may have grown
    return new Uint32Array(this.core.memory, at, words).slice();
  }

  grow(name, bytes) {
    const old = this[name];
    if (old && old.size >= bytes) {
      return false;
    }
    const size = Math.min(
      Math.max(bytes, old ? old.size * 2 : 65536),
      this.device.limits.maxStorageBufferBindingSize,
    );
    this[name] = this.device.createBuffer({
      size: Math.ceil(size / 4) * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    old?.destroy();
    this.group = null;
    return true;
  }

  /** Draws a frame. `moving`: a zoom is going on. `dpr`: pixels for one of the page. `paint`: paints pictures into the atlas, see painter.ts. */
  draw(moving, dpr, grid, paint) {
    const { core, device } = this;
    const t0 = performance.now();
    core.x.rd_plan(core.h, moving ? 1 : 0, this.head, PLAN);
    const t1 = performance.now();
    const plan = new Uint32Array(core.memory, this.head, PLAN).slice();
    const cam = new Float32Array(plan.buffer, 32, 3);
    const [records, rows, runs, changed, rowFrom, rowUntil, atlas, made] = plan;
    const bg = plan[11];
    const pictures = plan[12];
    const queue = device.queue;
    if (this.grow("records", records * REC + REC)) {
      if (records) {
        this.put(this.records, 0, this.read(0, 0, records * 8), records * REC);
      }
    } else if (changed) {
      const list = this.words(3, changed * 2);
      for (let k = 0; k < changed; k++) {
        const from = list[2 * k];
        const n = list[2 * k + 1] - from;
        this.put(
          this.records,
          from * REC,
          this.read(0, from * 8, n * 8),
          n * REC,
        );
      }
    }
    if (this.grow("rows", rows * ROW + ROW)) {
      if (rows) {
        this.put(this.rows, 0, this.read(1, 0, rows * 16), rows * ROW);
      }
    } else if (rowUntil > rowFrom) {
      this.put(
        this.rows,
        rowFrom * ROW,
        this.read(1, rowFrom * 16, (rowUntil - rowFrom) * 16),
        (rowUntil - rowFrom) * ROW,
      );
    }
    if (this.atlas?.width !== atlas) {
      this.atlas?.destroy();
      this.atlas = device.createTexture({
        size: [atlas, atlas],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.group = null;
    }
    // What the module leaves to the 2D canvas.
    if (pictures) {
      paint(this.words(4, pictures * 8), this.atlas);
    }
    queue.writeBuffer(
      this.camera,
      0,
      new Float32Array([
        cam[0],
        cam[1],
        cam[2],
        atlas,
        this.canvas.width,
        this.canvas.height,
        moving ? 1 : 0,
        dpr,
        ...this.shift,
        0,
        0,
      ]),
    );
    if (!this.group) {
      this.groups.clear();
      this.group = this.groupWith(this.atlas);
    }
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: [bg & 255, (bg >> 8) & 255, (bg >> 16) & 255, 255].map(
            (v) => (v / 255) * ((bg >>> 24) / 255),
          ),
        },
      ],
    });
    if (grid) {
      this.drawGrid(pass, cam, grid);
    }
    if (runs) {
      const list = this.words(2, runs * 3);
      pass.setPipeline(this.pipeline);
      let bound = -1;
      for (let k = 0; k < runs; k++) {
        const image = list[3 * k + 2];
        if (image !== bound) {
          if (image && !this.groups.has(image)) {
            this.groups.set(image, this.groupWith(this.images[image - 1]));
          }
          pass.setBindGroup(0, image ? this.groups.get(image) : this.group);
          bound = image;
        }
        pass.draw(6, list[3 * k + 1], 0, list[3 * k]);
      }
    }
    pass.end();
    queue.submit([encoder.finish()]);
    this.stats = {
      plan: t1 - t0,
      upload: performance.now() - t1,
      made,
    };
  }

  groupWith(texture) {
    return this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [this.camera, this.records, this.rows]
        .map((buffer, binding) => ({ binding, resource: { buffer } }))
        .concat([
          { binding: 3, resource: texture.createView() },
          { binding: 4, resource: this.sampler },
        ]),
    });
  }

  /** Makes a texture of an image the browser has loaded, and gives its number, from 1 on. */
  async addImage(image) {
    const { device } = this;
    const { naturalWidth: w, naturalHeight: h } = image;
    const most = device.limits.maxTextureDimension2D;
    const k = Math.min(1, most / w, most / h);
    const size = [
      Math.max(1, Math.round(w * k)),
      Math.max(1, Math.round(h * k)),
    ];
    const bitmap = await createImageBitmap(
      image,
      k < 1
        ? { resizeWidth: size[0], resizeHeight: size[1], resizeQuality: "high" }
        : {},
    );
    const format = "rgba8unorm";
    const levels = 1 + Math.floor(Math.log2(Math.max(...size)));
    const texture = device.createTexture({
      size,
      format,
      mipLevelCount: levels,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture(
      { source: bitmap },
      { texture, premultipliedAlpha: true },
      size,
    );
    bitmap.close();
    // Each smaller one from the one before.
    if (!this.halver) {
      const module = device.createShaderModule({ code: HALF });
      this.halver = device.createRenderPipeline({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format }] },
      });
    }
    const encoder = device.createCommandEncoder();
    for (let level = 1; level < levels; level++) {
      const view = (l) =>
        texture.createView({ baseMipLevel: l, mipLevelCount: 1 });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: view(level),
            loadOp: "clear",
            storeOp: "store",
            clearValue: [0, 0, 0, 0],
          },
        ],
      });
      pass.setPipeline(this.halver);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: this.halver.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: view(level - 1) },
            { binding: 1, resource: this.sampler },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
    return this.images.push(texture);
  }

  /** `grid`: size, step, dpr, and the colours of regular and bold lines as [r, g, b, 1]. */
  drawGrid(pass, cam, grid) {
    const { device } = this;
    if (!this.gridPipeline) {
      const module = device.createShaderModule({ code: GRID });
      this.gridPipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        fragment: {
          module,
          entryPoint: "fs",
          targets: [{ format: this.format }],
        },
      });
      this.gridBuffer = device.createBuffer({
        size: 64,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.gridGroup = device.createBindGroup({
        layout: this.gridPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.gridBuffer } }],
      });
    }
    device.queue.writeBuffer(
      this.gridBuffer,
      0,
      new Float32Array([
        cam[0],
        cam[1],
        cam[2],
        grid.size,
        grid.step,
        grid.dpr,
        0,
        0,
        ...grid.regular,
        ...grid.bold,
      ]),
    );
    pass.setPipeline(this.gridPipeline);
    pass.setBindGroup(0, this.gridGroup);
    pass.draw(3);
  }

  destroy() {
    this.device.destroy();
  }

  put(buffer, offset, at, bytes) {
    this.device.queue.writeBuffer(buffer, offset, this.core.memory, at, bytes);
  }
}
