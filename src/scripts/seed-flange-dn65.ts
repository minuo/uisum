/**
 * 真实标准测试数据生成：DN65 PN10 板式平焊（平板）突面法兰 PL-RF
 * 标准口径：HG/T 20592-2009 PN10 PL-RF，A 系列钢管（外径 76.1 mm）
 *   法兰外径 D = 185，螺栓孔中心圆 K = 145，螺栓孔 L = 18（8 个，M16，跨中布置）
 *   法兰厚度 C = 20，密封面外径 d = 122，密封面高度 f1 = 3（RF），法兰内径 B1 = 77.5
 * 输出：二进制 STL（解析精确网格，流形水密自检）+ 4 张真实网格渲染的转台 WebP + meta.json
 * 用法：pnpm tsx src/scripts/seed-flange-dn65.ts
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import earcut from "earcut";

const SLUG = "dn65-pn10-flange";
const OUT_DIR = path.resolve(".data", "seed", SLUG);

// HG/T 20592-2009 PN10 DN65 PL-RF（A 系列），单位 mm
const SPEC = {
  standard: "HG/T 20592-2009",
  series: "A",
  dn: 65,
  pn: 10,
  pipe_od: 76.1,
  D: 185,       // 法兰外径
  K: 145,       // 螺栓孔中心圆直径
  L: 18,        // 螺栓孔直径
  n: 8,         // 螺栓孔数量（M16）
  bolt: "M16",
  C: 20,        // 法兰盘厚度（不含 RF 凸台）
  d: 122,       // RF 密封面外径
  f1: 3,        // RF 密封面高度
  B1: 77.5,     // 法兰内径
  density_g_cm3: 7.85, // 20# 钢密度
};
const H = SPEC.C + SPEC.f1; // 总高 23 mm

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

const tris: Tri[] = [];
const SEG = 360; // 外圆/凸台/内孔分段（1°）
const HOLE_SEG = 60;

function circle(cx: number, cy: number, r: number, seg: number, phase = 0): number[] {
  const flat: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = phase + (2 * Math.PI * i) / seg;
    flat.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return flat;
}

function orientTriangle(a: V3, b: V3, c: V3, expectDir: V3): Tri {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * expectDir[0] + ny * expectDir[1] + nz * expectDir[2] < 0) return [a, c, b];
  return [a, b, c];
}

// 1. 平面区域带洞三角化（底面 z=0、台阶环面 z=C、凸台顶面 z=H）
function addPlanarRing(outer: number[], holes: number[][], z: number, dir: 1 | -1) {
  const all = [...outer];
  const holeIndices: number[] = [];
  for (const h of holes) {
    holeIndices.push(all.length / 2);
    all.push(...h);
  }
  const indices = earcut(all, holeIndices, 2);
  const at = (i: number): V3 => [all[i * 2]!, all[i * 2 + 1]!, z];
  for (let i = 0; i < indices.length; i += 3) {
    tris.push(orientTriangle(at(indices[i]!), at(indices[i + 1]!), at(indices[i + 2]!), [0, 0, dir]));
  }
}

const outer2d = circle(0, 0, SPEC.D / 2, SEG);
const bore2d = circle(0, 0, SPEC.B1 / 2, SEG);
const rf2d = circle(0, 0, SPEC.d / 2, SEG);
const bolt2ds: number[][] = [];
const boltCenters: Array<[number, number]> = [];
for (let j = 0; j < SPEC.n; j++) {
  const phase = Math.PI / SPEC.n + (2 * Math.PI * j) / SPEC.n; // 22.5° 起，跨中对称
  const cx = (SPEC.K / 2) * Math.cos(phase);
  const cy = (SPEC.K / 2) * Math.sin(phase);
  boltCenters.push([cx, cy]);
  bolt2ds.push(circle(cx, cy, SPEC.L / 2, HOLE_SEG));
}

addPlanarRing(outer2d, [bore2d, ...bolt2ds], 0, -1);          // 底面（背面）
addPlanarRing(outer2d, [rf2d, ...bolt2ds], SPEC.C, 1);        // 法兰盘正面环台（扣掉 RF 凸台与外圆）
addPlanarRing(rf2d, [bore2d], H, 1);                          // RF 密封面顶面

// 2. 圆柱侧壁（朝外或朝孔内）
function addWall(cx: number, cy: number, r: number, z0: number, z1: number, seg: number, phase: number, outward: boolean) {
  for (let i = 0; i < seg; i++) {
    const a0 = phase + (2 * Math.PI * i) / seg;
    const a1 = phase + (2 * Math.PI * (i + 1)) / seg;
    const p00: V3 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), z0];
    const p10: V3 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1), z0];
    const p01: V3 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), z1];
    const p11: V3 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1), z1];
    const amid = (a0 + a1) / 2;
    const rad: V3 = [outward ? Math.cos(amid) : -Math.cos(amid), outward ? Math.sin(amid) : -Math.sin(amid), 0];
    tris.push(orientTriangle(p00, p10, p11, rad));
    tris.push(orientTriangle(p00, p11, p01, rad));
  }
}

addWall(0, 0, SPEC.D / 2, 0, SPEC.C, SEG, 0, true);            // 法兰外圆柱
addWall(0, 0, SPEC.d / 2, SPEC.C, H, SEG, 0, true);            // RF 凸台侧壁
addWall(0, 0, SPEC.B1 / 2, 0, H, SEG, 0, false);               // 内通孔壁（贯穿 H）
for (let j = 0; j < SPEC.n; j++) {
  const [cx, cy] = boltCenters[j]!;
  addWall(cx, cy, SPEC.L / 2, 0, SPEC.C, HOLE_SEG, 0, false); // 螺栓通孔壁（局部相位须与平面孔边界一致为 0）
}

// 3. 水密与流形自检：每条无向边恰有 2 条有向边且互为反向，顶点全部被引用
const vertMap = new Map<string, number>();
const vertList: V3[] = [];
const vid = (p: V3): number => {
  const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;
  let id = vertMap.get(key);
  if (id === undefined) {
    id = vertList.length;
    vertMap.set(key, id);
    vertList.push(p);
  }
  return id;
};
const undirected = new Map<string, number>();
const directed = new Map<string, number>();
for (const [a, b, c] of tris) {
  const ids = [vid(a), vid(b), vid(c)];
  for (let k = 0; k < 3; k++) {
    const u = ids[k]!, v = ids[(k + 1) % 3]!;
    if (u === v) continue;
    const uk = u < v ? `${u}-${v}` : `${v}-${u}`;
    undirected.set(uk, (undirected.get(uk) ?? 0) + 1);
    const dk = `${u}->${v}`;
    directed.set(dk, (directed.get(dk) ?? 0) + 1);
  }
}
let badEdges = 0;
for (const count of undirected.values()) if (count !== 2) badEdges++;
for (const [key, count] of directed.entries()) {
  const [u, v] = key.split("->").map(Number);
  if ((directed.get(`${v}->${u}`) ?? 0) !== count) badEdges++;
}
if (badEdges > 0) throw new Error(`网格非闭合流形：异常有向边 ${badEdges}`);

// 4. 有向体积与包围盒
let volumeMm3 = 0;
const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
for (const [a, b, c] of tris) {
  volumeMm3 += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  for (const p of [a, b, c]) {
    for (const k of [0, 1, 2] as const) { min[k] = Math.min(min[k], p[k]!); max[k] = Math.max(max[k], p[k]!); }
  }
}
const bbox: [number, number, number] = [
  Number((max[0] - min[0]).toFixed(4)),
  Number((max[1] - min[1]).toFixed(4)),
  Number((max[2] - min[2]).toFixed(4)),
];
const massKg = (volumeMm3 / 1000) * SPEC.density_g_cm3 / 1000;

// 5. 写二进制 STL（80 字节头 + uint32 面数 + 每面 50 字节）
const stl = Buffer.alloc(84 + tris.length * 50);
Buffer.from("UISUM DN65 PN10 PL-RF HG/T20592 A-series parametric").copy(stl, 0);
stl.writeUInt32LE(tris.length, 80);
tris.forEach(([a, b, c], i) => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  const off = 84 + i * 50;
  stl.writeFloatLE(nx, off); stl.writeFloatLE(ny, off + 4); stl.writeFloatLE(nz, off + 8);
  stl.writeFloatLE(a[0], off + 12); stl.writeFloatLE(a[1], off + 16); stl.writeFloatLE(a[2], off + 20);
  stl.writeFloatLE(b[0], off + 24); stl.writeFloatLE(b[1], off + 28); stl.writeFloatLE(b[2], off + 32);
  stl.writeFloatLE(c[0], off + 36); stl.writeFloatLE(c[1], off + 40); stl.writeFloatLE(c[2], off + 44);
});

mkdirSync(path.join(OUT_DIR, "sources"), { recursive: true });
mkdirSync(path.join(OUT_DIR, "previews"), { recursive: true });
writeFileSync(path.join(OUT_DIR, "sources", `${SLUG}.stl`), stl);

// 6. 纯 TS 正交 z-buffer 光栅化渲染 4 个视角 → PNG → cwebp 转 WebP
function renderView(azDeg: number, elDeg: number, name: string) {
  const W = 400, H = 400;
  const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
  // 相机基向量：右 right、上 up、视线朝相机 dir
  const dir: V3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const right: V3 = [-Math.sin(az), Math.cos(az), 0];
  const up: V3 = [
    dir[1] * right[2] - dir[2] * right[1],
    dir[2] * right[0] - dir[0] * right[2],
    dir[0] * right[1] - dir[1] * right[0],
  ];
  const scale = 305 / SPEC.D; // 外圆约占画面 76%
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
  const project = (p: V3): [number, number, number] => {
    const x = p[0] - cx, y = p[1] - cy, z = p[2] - cz;
    return [W / 2 + (x * right[0] + y * right[1] + z * right[2]) * scale,
            H / 2 - (x * up[0] + y * up[1] + z * up[2]) * scale,
            x * dir[0] + y * dir[1] + z * dir[2]];
  };

  const buf = new Uint8Array(W * H * 3);
  const zbuf = new Float64Array(W * H).fill(-Infinity);
  for (let i = 0; i < W * H; i++) { buf[i * 3] = 246; buf[i * 3 + 1] = 248; buf[i * 3 + 2] = 251; }

  const lights = [
    { d: [0.35, 0.45, 0.82] as [number, number, number], w: 0.72 },   // 主光（随相机略偏）
    { d: [-0.6, -0.35, 0.72] as [number, number, number], w: 0.28 },  // 补光
  ];
  const toCam = (v: V3): V3 => [
    v[0] * right[0] + v[1] * right[1] + v[2] * right[2],
    v[0] * up[0] + v[1] * up[1] + v[2] * up[2],
    v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2],
  ];

  for (const [a, b, c] of tris) {
    const pa = project(a), pb = project(b), pc = project(c);
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (Math.abs(area) < 1e-9) continue;
    // 背面剔除（相机方向点积）
    const nWorld: V3 = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const nl = Math.hypot(nWorld[0], nWorld[1], nWorld[2]) || 1;
    const nc = toCam([nWorld[0] / nl, nWorld[1] / nl, nWorld[2] / nl]);
    if (nc[2] <= 0.001) continue;

    let lum = 0.14;
    for (const l of lights) {
      const ll = Math.hypot(l.d[0], l.d[1], l.d[2]);
      const ndotl = Math.max(0, (nc[0] * l.d[0] + nc[1] * l.d[1] + nc[2] * l.d[2]) / (ll * Math.hypot(l.d[0], l.d[1], l.d[2])));
      lum += l.w * ndotl;
    }
    lum = Math.min(1.15, lum);
    const base: [number, number, number] = [188, 198, 212];
    const r = Math.round(Math.min(255, base[0] * lum));
    const g = Math.round(Math.min(255, base[1] * lum));
    const bl = Math.round(Math.min(255, base[2] * lum));

    const minX = Math.max(0, Math.floor(Math.min(pa[0], pb[0], pc[0])));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(pa[0], pb[0], pc[0])));
    const minY = Math.max(0, Math.floor(Math.min(pa[1], pb[1], pc[1])));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(pa[1], pb[1], pc[1])));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((pb[0] - px) * (pc[1] - py) - (pb[1] - py) * (pc[0] - px)) / area;
        const w1 = ((pc[0] - px) * (pa[1] - py) - (pc[1] - py) * (pa[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
        const z = w0 * pa[2] + w1 * pb[2] + w2 * pc[2];
        const idx = y * W + x;
        if (z > zbuf[idx]!) {
          zbuf[idx] = z;
          buf[idx * 3] = r; buf[idx * 3 + 1] = g; buf[idx * 3 + 2] = bl;
        }
      }
    }
  }

  // PNG 编码（RGBA，8bit）
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (const byte of b) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const rowStart = y * (1 + W * 3);
    raw[rowStart] = 0;
    for (let x = 0; x < W; x++) {
      const s = (y * W + x) * 3, d = rowStart + 1 + x * 3;
      raw[d] = buf[s]!; raw[d + 1] = buf[s + 1]!; raw[d + 2] = buf[s + 2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8bit RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  const tmpPng = path.join(OUT_DIR, `previews/${name}.png`);
  const outWebp = path.join(OUT_DIR, `previews/${name}.webp`);
  writeFileSync(tmpPng, png);
  execFileSync("cwebp", ["-quiet", "-q", "85", tmpPng, "-o", outWebp]);
  rmSync(tmpPng);
}

// 四个真实机位：RF 密封面主视轴测、正俯密封面、背面仰视（焊端侧）、侧后低仰角（看厚度与凸台台阶）
renderView(35, 36, "turntable_1");
renderView(0, 89.5, "turntable_2");
renderView(215, -40, "turntable_3");
renderView(-60, 14, "turntable_4");

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const webpSizes = [1, 2, 3, 4].map((i) => readFileSync(path.join(OUT_DIR, "previews", `turntable_${i}.webp`)).length);
console.log(` - 转台 WebP 大小：${webpSizes.join(", ")} 字节（合计 ${(webpSizes.reduce((a, b) => a + b, 0) / 1024).toFixed(1)} KB）`);

const meta = {
  schema_version: 1,
  title: "DN65 PN10 板式平焊平板法兰 PL-RF（HG/T 20592 A 系列）3D 模型",
  summary:
    `按 HG/T 20592-2009 PN10 板式平焊（PL）突面（RF）法兰 A 系列尺寸精确建模：法兰外径 D=185 mm，` +
    `螺栓孔中心圆 K=145 mm，8-φ18 mm 螺栓通孔（配 M16，跨中 22.5° 对称布置），法兰厚度 C=20 mm，` +
    `RF 突面密封面外径 d=122 mm、高 f1=3 mm（总高 23 mm），法兰内径 B1=77.5 mm（配 φ76.1 mm 钢管）。` +
    `解析网格封闭流形（逐边配对水密校验通过），总体积 ${(volumeMm3 / 1000).toFixed(2)} cm³，` +
    `按 20# 钢密度 7.85 g/cm³ 计理论净重约 ${massKg.toFixed(2)} kg（未扣坡口角与倒角，参考质量约 2.84–3.3 kg）。` +
    `适用场景：低压水、蒸汽、油品管路连接与装配示意；如需加工图纸请自行复核坡口与公差标注。`,
  kind: "3d",
  source: {
    statement: `自产参数化解析建模，几何尺寸取自公开标准 ${SPEC.standard} PN10 DN65 PL-RF（A 系列）尺寸表，非第三方模型搬运`,
    origin: "self",
    author: "UISUM",
  },
  license: {
    statement: "CC0-1.0 公有领域奉献（几何尺寸源自国家标准公开参数）",
    spdx: "CC0-1.0",
    attribution_required: false,
  },
  formats: [
    {
      format: "stl",
      file: `sources/${SLUG}.stl`,
      software: "UISUM Parametric CAD (TypeScript + earcut)",
      software_version: "1.0.0",
      sha256: sha256(stl),
      byte_size: stl.length,
    },
  ],
  units: "mm",
  geometry: {
    poly_count: tris.length,
    bbox,
    is_watertight: true,
    is_printable: true,
  },
  classification: {
    categories: ["mechanical/flanges"],
    tags: ["法兰", "平板法兰", "DN65", "PN10", "PL-RF", "平焊法兰", "HG/T20592", "管件", "stl"],
  },
  previews: {},
};

writeFileSync(path.join(OUT_DIR, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

console.log("法兰 STL 与预览图生成完成：");
console.log(` - 目录：${OUT_DIR}`);
console.log(` - 面数：${tris.length}，包围盒：${bbox.join(" × ")} mm，水密流形：通过（异常边 0）`);
console.log(` - 网格体积：${(volumeMm3 / 1000).toFixed(2)} cm³，理论净重（7.85 g/cm³）：${massKg.toFixed(3)} kg`);
console.log(` - STL 字节：${stl.length}，SHA-256：${sha256(stl)}`);
