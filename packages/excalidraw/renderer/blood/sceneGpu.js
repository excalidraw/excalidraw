/* global GPUBufferUsage, GPUTextureUsage, GPUMapMode, BigUint64Array */
// @ts-nocheck
// Draws the scene with WebGPU, from the records gpu.blood makes. One pipeline, one buffer, back to front.
const WGSL = /* wgsl */ `
struct Camera { origin: vec2f, scale: f32, atlas: f32, size: vec2f, moving: f32, pad: f32, shift: vec2f, pads: vec2f }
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
  // The normals of the cuts at both ends of a line, or nothing.
  @location(6) @interpolate(flat) cuts: vec4f,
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
  o.row = select(0xffffffffu, ix, (flags & 3u) != 0u);
  o.color = vec4f(color.rgb * color.a, color.a);
  var p = vec2f(0.0);
  if (kind == 0u) {
    let a = (bitcast<vec2f>(r.a.xy) + row.xy) * s + cam.origin + shift;
    let b = (bitcast<vec2f>(r.a.zw) + row.xy) * s + cam.origin + shift;
    o.cuts = vec4f(normal(r.b.y & 0xffffu), normal(r.b.y >> 16u));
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
    let y = (bitcast<vec2f>(r.a.xy) + row.y) * s + cam.origin.y + shift.y;
    let left = (bitcast<vec2f>(r.a.zw) + row.x) * s + cam.origin.x + shift.x;
    let right = (bitcast<vec2f>(r.b.xy) + row.x) * s + cam.origin.x + shift.x;
    let h = max(y.y - y.x, 1e-4);
    let ml = (left.y - left.x) / h;
    let mr = (right.y - right.x) / h;
    let py = select(y.x - 1.0, y.y + 1.0, u.y > 0.5);
    let t = py - y.x;
    let xl = max(left.x + ml * t - sqrt(1.0 + ml * ml), min(left.x, left.y) - 1.0);
    let xr = min(right.x + mr * t + sqrt(1.0 + mr * mr), max(right.x, right.y) + 1.0);
    p = vec2f(select(xl, xr, u.x > 0.5), py);
    o.a = vec4f(left.x, ml, right.x, mr);
    o.b = vec4f(y, 0.0, 0.0);
  } else if (own) {
    // An image with its own texture. One pixel more on each side, for smooth edges.
    let corner = bitcast<vec2f>(r.a.xy);
    let size = bitcast<vec2f>(r.a.zw);
    let middle = rows[ix].hole.yz * 0.5;
    let at = corner + mix(vec2f(-1.0 / s), size + 1.0 / s, u);
    let d = at - middle;
    // Unturned ones start at a whole pixel.
    let first = (row.xy + corner) * s + cam.origin;
    let snap = select(vec2f(0.0), floor(first + 0.5) - first, row.w == 0.0);
    p = (middle + vec2f(d.x * row.z - d.y * row.w, d.x * row.w + d.y * row.z) + row.xy) * s + cam.origin + snap;
    o.uv = at - corner;
    o.a = vec4f(size, rows[ix].hole.x, s);
    o.b = vec4f(unpack2x16unorm(r.b.x), unpack2x16unorm(r.b.y));
  } else {
    let made = bitcast<f32>(r.b.y);
    let ratio = s / made;
    let off = vec2f(f32(r.a.z & 0xffffu), f32(r.a.z >> 16u)) - 32768.0;
    let size = vec2f(f32(r.a.w & 0xffffu), f32(r.a.w >> 16u));
    var uv = vec2f(f32(r.b.x & 0xffffu), f32(r.b.x >> 16u));
    let pen = (bitcast<vec2f>(r.a.xy) + row.xy) * s + cam.origin + select(shift, vec2f(0.0), (r.b.w & 11u) == 11u);
    let exact = abs(ratio - 1.0) < 1e-4;
    if (kind == 3u) {
      p = select(pen, floor(pen + 0.5), exact) + (off + u * size) * ratio;
      // Nothing of what is next to it in the atlas.
      o.b = vec4f(uv + 0.5, uv + size - 0.5) / cam.atlas;
    } else if (exact && row.w == 0.0) {
      // On a whole row, and at the nearest of the four places between two columns.
      let q = floor(pen.x * 4.0 + 0.5);
      let x = floor(q / 4.0);
      uv.x += (q - 4.0 * x) * size.x;
      p = vec2f(x, floor(pen.y + 0.5)) + off + u * size;
    } else {
      let d = (off + u * size) * ratio;
      p = pen + vec2f(d.x * row.z - d.y * row.w, d.x * row.w + d.y * row.z);
    }
    o.uv = (uv + u * size) / cam.atlas;
  }
  o.at = vec4f(p.x / cam.size.x * 2.0 - 1.0, 1.0 - p.y / cam.size.y * 2.0, 0.0, 1.0);
  return o;
}

@fragment fn fs(v: Varying) -> @location(0) vec4f {
  let p = v.at.xy;
  let kind = v.kind & 3u;
  var c = 1.0;
  var color = v.color;
  if (kind == 0u) {
    let d = v.a.zw - v.a.xy;
    let q = p - v.a.xy;
    let start = any(v.cuts.xy != vec2f(0.0));
    let end = any(v.cuts.zw != vec2f(0.0));
    if (v.b.y < 0.5) {
      let x = select(vec2f(1.0, 0.0), d / max(v.b.z, 1e-6), v.b.z > 1e-6);
      let t = dot(q, x);
      c = clamp(1.0 - abs(q.y * x.x - q.x * x.y), 0.0, 1.0)
        * max(select(clamp(0.5 + v.b.y + t, 0.0, 1.0), 1.0, start) + select(clamp(0.5 + v.b.y + v.b.z - t, 0.0, 1.0), 1.0, end) - 1.0, 0.0);
    } else {
      let t = clamp(dot(q, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
      c = clamp(0.5 + v.b.x - length(q - d * t), 0.0, 1.0);
    }
    if ((start && dot(q, v.cuts.xy) < 0.0) || (end && dot(p - v.a.zw, v.cuts.zw) >= 0.0)) { c = 0.0; }
  } else if (kind == 1u) {
    let t = p.y - v.b.x;
    let l = clamp(0.5 + (p.x - v.a.x - v.a.y * t) / sqrt(1.0 + v.a.y * v.a.y), 0.0, 1.0);
    let r = clamp(0.5 + (v.a.z + v.a.w * t - p.x) / sqrt(1.0 + v.a.w * v.a.w), 0.0, 1.0);
    c = max(l + r - 1.0, 0.0);
    let below = p.y - v.b.x;
    let above = v.b.y - p.y;
    c *= select(select(0.0, 1.0, below >= 0.0), clamp(0.5 + below, 0.0, 1.0), (v.kind & 4u) != 0u);
    c *= select(select(0.0, 1.0, above > 0.0), clamp(0.5 + above, 0.0, 1.0), (v.kind & 8u) != 0u);
  }
  let own = (v.kind & 7u) == 7u;
  let share = clamp(v.uv / v.a.xy, vec2f(0.0), vec2f(1.0));
  let texels = abs(v.b.zw - v.b.xy) * vec2f(textureDimensions(atlas, 0)) / max(v.a.xy * v.a.w, vec2f(1e-6));
  let near = select(v.uv, clamp(v.uv, v.b.xy, v.b.zw), kind == 3u);
  let texel = textureSampleLevel(atlas, smooth_, select(near, mix(v.b.xy, v.b.zw, share), own), select(0.0, max(log2(max(texels.x, texels.y)), 0.0), own));
  if (kind == 2u) { c = texel.a; }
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
  /** Null when there is no WebGPU, or only one made of software and `anyAdapter` is false. */
  static async open(canvas, core, { anyAdapter = false } = {}) {
    const adapter = await navigator.gpu
      ?.requestAdapter({ powerPreference: "high-performance" })
      .catch(() => null);
    if (!adapter || (adapter.info?.isFallbackAdapter && !anyAdapter)) {
      return null;
    }
    const most = Math.min(adapter.limits.maxStorageBufferBindingSize, 1 << 30);
    const timed = adapter.features.has("timestamp-query")
      ? ["timestamp-query"]
      : [];
    const device = await adapter.requestDevice({
      requiredFeatures: timed,
      requiredLimits: {
        maxStorageBufferBindingSize: most,
        maxBufferSize:
          Math.max(most, 1 << 28) <= adapter.limits.maxBufferSize
            ? Math.max(most, 1 << 28)
            : adapter.limits.maxBufferSize,
      },
    });
    return new SceneGpu(canvas, core, adapter, device);
  }

  constructor(canvas, core, adapter, device) {
    this.canvas = canvas;
    this.core = core;
    this.device = device;
    this.name = [
      adapter.info?.vendor,
      adapter.info?.architecture,
      adapter.info?.description,
      adapter.info?.isFallbackAdapter ? "(software)" : "",
    ]
      .filter(Boolean)
      .join(" ");
    this.context = canvas.getContext("webgpu");
    const format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format, alphaMode: "premultiplied" });
    const module = device.createShaderModule({ code: WGSL });
    const over = {
      operation: "add",
      srcFactor: "one",
      dstFactor: "one-minus-src-alpha",
    };
    this.pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: {
        module,
        entryPoint: "fs",
        targets: [{ format, blend: { color: over, alpha: over } }],
      },
    });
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
    this.lent = { at: 0, bytes: 0 };
    this.stats = { plan: 0, upload: 0, runs: 0, made: 0, records: 0 };
  }

  /** Copies words out of the module's own tables and gives where they are. */
  read(what, from, words) {
    if (this.lent.bytes < words * 4) {
      if (this.lent.at) {
        this.core.free(this.lent.at, this.lent.bytes);
      }
      this.lent.bytes = Math.max(words * 4, this.lent.bytes * 2, 65536);
      this.lent.at = this.core.alloc(this.lent.bytes);
    }
    this.core.x.rd_copy(this.core.h, what, from, this.lent.at, words);
    return this.lent.at;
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

  /** Draws a frame. `moving`: a zoom is going on. `paint`: paints pictures into the atlas, see painter.ts. True when it should be drawn again once that is over. */
  draw(moving, grid = null, paint = null) {
    this.paint = paint ?? this.paint;
    const { core, device } = this;
    const t0 = performance.now();
    core.x.rd_plan(core.h, moving ? 1 : 0, this.head, PLAN);
    const t1 = performance.now();
    const plan = new Uint32Array(core.memory, this.head, PLAN).slice();
    const cam = new Float32Array(plan.buffer, 40, 3);
    const [
      records,
      rows,
      runs,
      uploads,
      changed,
      rowFrom,
      rowUntil,
      atlas,
      rough,
      made,
    ] = plan;
    const queue = device.queue;
    if (this.grow("records", records * REC + REC)) {
      if (records) {
        this.put(this.records, 0, this.read(0, 0, records * 8), records * REC);
      }
    } else if (changed) {
      const at = this.read(4, 0, changed * 2);
      const list = new Uint32Array(core.memory, at, changed * 2).slice();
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
    if (uploads) {
      const list = new Uint32Array(
        core.memory,
        this.read(3, 0, uploads * 5),
        uploads * 5,
      ).slice();
      const last = 5 * (uploads - 1);
      const words = list[last + 4] + list[last + 2] * list[last + 3];
      const at = this.read(5, 0, words);
      for (let k = 0; k < uploads; k++) {
        const [x, y, w, h, from] = list.subarray(5 * k, 5 * k + 5);
        queue.writeTexture(
          { texture: this.atlas, origin: [x, y] },
          core.memory,
          { offset: at + from * 4, bytesPerRow: w * 4 },
          [w, h],
        );
      }
    }
    // What the module leaves to the 2D canvas.
    if (plan[14]) {
      this.paint(
        new Uint32Array(
          core.memory,
          this.read(6, 0, plan[14] * 14),
          plan[14] * 14,
        ).slice(),
        this.atlas,
      );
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
        0,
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
    const bg = plan[13];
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
      timestampWrites: this.clock
        ? {
            querySet: this.clock.set,
            beginningOfPassWriteIndex: 0,
            endOfPassWriteIndex: 1,
          }
        : undefined,
    });
    if (grid) {
      this.drawGrid(pass, cam, grid);
    }
    if (runs) {
      const list = new Uint32Array(
        core.memory,
        this.read(2, 0, runs * 3),
        runs * 3,
      );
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
    if (this.clock) {
      encoder.resolveQuerySet(this.clock.set, 0, 2, this.clock.buffer, 0);
    }
    queue.submit([encoder.finish()]);
    this.stats = {
      plan: t1 - t0,
      upload: performance.now() - t1,
      runs,
      made,
      records,
    };
    return !!rough;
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
          targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }],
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

  /** Milliseconds the GPU takes for the scene, for the benchmark; null when it does not say. */
  async gpuTime() {
    if (!this.device.features.has("timestamp-query")) {
      return null;
    }
    this.clock ??= {
      set: this.device.createQuerySet({ type: "timestamp", count: 2 }),
      buffer: this.device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }),
    };
    this.draw(false);
    const out = this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.clock.buffer, 0, out, 0, 16);
    this.device.queue.submit([encoder.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const [a, b] = new BigUint64Array(out.getMappedRange());
    out.destroy();
    this.clock = null;
    return Number(b - a) / 1e6;
  }

  destroy() {
    this.device.destroy();
  }

  put(buffer, offset, at, bytes) {
    this.device.queue.writeBuffer(buffer, offset, this.core.memory, at, bytes);
  }
}
