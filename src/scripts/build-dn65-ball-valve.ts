/**
 * DN65 PN16 法兰球阀（Q41F-16C 参考构型）参数化测试包生成脚本
 * 供 macOS 无 SolidWorks 环境下手动测试后台「上传 bundle.zip → Worker 校验 → 审核发布」流程。
 *
 * 参考尺寸（mm，仅作选型/上传流程测试，不作为加工依据）：
 *  - 公称通径 DN65，全通径流道内径 65（R=32.5）
 *  - 法兰外径 D=185，螺栓孔中心圆 K=145，4-φ18（跨中 45° 布置，避开顶部手柄），法兰厚 C=22
 *  - 结构长度（法兰端面间距）L=290（GB/T 12221 系列 1 参考值）
 *  - 手柄处于全开位置（与管道轴线 X 平行）
 *
 * 输出：二进制 STL + 分组 OBJ + 4 张 800×800 真实网格渲染 WebP + meta.json，随后由 pnpm preprocess 打包。
 * 用法：pnpm tsx src/scripts/build-dn65-ball-valve.ts
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import earcut from "earcut";
import { imageSize } from "image-size";

const SLUG = "dn65-ball-valve-pn16";
const OUT_DIR = path.resolve(".data", "seed", SLUG);

type V3 = [number, number, number];
type RGB = [number, number, number];
interface TaggedTri { tri: [V3, V3, V3]; color: RGB }

const CAST_BLUE: RGB = [46, 102, 178];     // 铸钢阀体烤漆蓝
const STEEL: RGB = [190, 200, 212];        // 机加工钢本色
const ZINC: RGB = [166, 176, 190];         // 镀锌手柄杆
const RED_GRIP: RGB = [212, 48, 42];       // 红色浸塑手柄套
const DARK_STEEL: RGB = [126, 136, 150];

const tagged: TaggedTri[] = [];
const rawTris: Array<[V3, V3, V3]> = [];

function pushTri(a: V3, b: V3, c: V3, expectDir: V3, color: RGB) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (Math.hypot(nx, ny, nz) < 1e-6) return; // 跳过退化三角形
  const t: [V3, V3, V3] = nx * expectDir[0] + ny * expectDir[1] + nz * expectDir[2] < 0 ? [a, c, b] : [a, b, c];
  tagged.push({ tri: t, color });
  rawTris.push(t);
}

function pushQuad(p00: V3, p10: V3, p11: V3, p01: V3, expectDir: V3, color: RGB) {
  pushTri(p00, p10, p11, expectDir, color);
  pushTri(p00, p11, p01, expectDir, color);
}

// 轴向坐标 w 与截面局部坐标 (u, v) 映射到三维坐标
function framePoint(axis: "x" | "z", w: number, u: number, v: number): V3 {
  return axis === "x" ? [w, u, v] : [u, v, w];
}
function frameDir(axis: "x" | "z", dw: number, du: number, dv: number): V3 {
  return axis === "x" ? [dw, du, dv] : [du, dv, dw];
}

function ringPts(axis: "x" | "z", w: number, cx: number, cy: number, r: number, seg: number, phase: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < seg; i++) {
    const a = phase + (2 * Math.PI * i) / seg;
    out.push(framePoint(axis, w, cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return out;
}

/** 空心圆台/圆筒（外半径 r0→r1，内通孔半径 boreR，两端环形封口） */
function addFrustumTube(
  axis: "x" | "z", c1: number, c2: number, r0: number, r1: number, boreR: number,
  seg: number, phase: number, color: RGB,
) {
  const o0 = ringPts(axis, c1, 0, 0, r0, seg, phase);
  const o1 = ringPts(axis, c2, 0, 0, r1, seg, phase);
  const i0 = ringPts(axis, c1, 0, 0, boreR, seg, phase);
  const i1 = ringPts(axis, c2, 0, 0, boreR, seg, phase);
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    const am = phase + (2 * Math.PI * (i + 0.5)) / seg;
    const rad = frameDir(axis, 0, Math.cos(am), Math.sin(am));
    const negRad: V3 = [-rad[0], -rad[1], -rad[2]];
    pushQuad(o0[i]!, o0[j]!, o1[j]!, o1[i]!, rad, color);           // 外壁
    pushQuad(i0[i]!, i0[j]!, i1[j]!, i1[i]!, negRad, color);        // 内壁
    pushQuad(o0[i]!, o0[j]!, i0[j]!, i0[i]!, frameDir(axis, -1, 0, 0), color); // c1 端环面
    pushQuad(o1[i]!, o1[j]!, i1[j]!, i1[i]!, frameDir(axis, 1, 0, 0), color);  // c2 端环面
  }
}

/** 实心圆柱 / 棱柱（扇形端盖封口） */
function addSolidPrism(axis: "x" | "z", c1: number, c2: number, r: number, seg: number, phase: number, color: RGB) {
  const p0 = ringPts(axis, c1, 0, 0, r, seg, phase);
  const p1 = ringPts(axis, c2, 0, 0, r, seg, phase);
  const c0 = framePoint(axis, c1, 0, 0);
  const c1c = framePoint(axis, c2, 0, 0);
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    const am = phase + (2 * Math.PI * (i + 0.5)) / seg;
    const rad = frameDir(axis, 0, Math.cos(am), Math.sin(am));
    pushQuad(p0[i]!, p0[j]!, p1[j]!, p1[i]!, rad, color);
    pushTri(c0, p0[i]!, p0[j]!, frameDir(axis, -1, 0, 0), color);
    pushTri(c1c, p1[i]!, p1[j]!, frameDir(axis, 1, 0, 0), color);
  }
}

/** 带中心孔 + 多个偏心螺栓孔的法兰盘（局部平面内三角化） */
function addFlangeWithBolts(
  x1: number, x2: number, outerR: number, boreR: number, boltCircleR: number, boltR: number, boltCount: number,
  color: RGB,
) {
  const SEG = 120, HSEG = 32;
  const outer: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = (2 * Math.PI * i) / SEG;
    outer.push(outerR * Math.cos(a), outerR * Math.sin(a));
  }
  const bore: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = (2 * Math.PI * i) / SEG;
    bore.push(boreR * Math.cos(a), boreR * Math.sin(a));
  }
  const holes: number[][] = [bore];
  const holeCenters: Array<[number, number]> = [];
  for (let k = 0; k < boltCount; k++) {
    const a = Math.PI / boltCount + (2 * Math.PI * k) / boltCount; // 45° 跨中，避开 Y=0 顶部的阀杆与手柄
    const cx = boltCircleR * Math.cos(a), cy = boltCircleR * Math.sin(a);
    holeCenters.push([cx, cy]);
    const ring: number[] = [];
    for (let i = 0; i < HSEG; i++) {
      const t = (2 * Math.PI * i) / HSEG;
      ring.push(cx + boltR * Math.cos(t), cy + boltR * Math.sin(t));
    }
    holes.push(ring);
  }

  const to3d = (u: number, v: number, w: number): V3 => [w, u, v];
  const addRingFace = (w: number, dir: 1 | -1) => {
    const flat = [...outer];
    const holeIdx: number[] = [];
    for (const h of holes) { holeIdx.push(flat.length / 2); flat.push(...h); }
    const idx = earcut(flat, holeIdx, 2);
    for (let i = 0; i < idx.length; i += 3) {
      const a = to3d(flat[idx[i]! * 2]!, flat[idx[i]! * 2 + 1]!, w);
      const b = to3d(flat[idx[i + 1]! * 2]!, flat[idx[i + 1]! * 2 + 1]!, w);
      const c = to3d(flat[idx[i + 2]! * 2]!, flat[idx[i + 2]! * 2 + 1]!, w);
      pushTri(a, b, c, [dir, 0, 0], color);
    }
  };
  addRingFace(x1, -1);
  addRingFace(x2, 1);

  // 外圆柱面与内孔壁（中点角直接取 (i+0.5)/seg，避免末端接缝角绕回）
  const addWall2d = (pts2: number[], wA: number, wB: number, outward: boolean) => {
    const seg = pts2.length / 2;
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const am = (2 * Math.PI * (i + 0.5)) / seg;
      const rad: V3 = [0, (outward ? 1 : -1) * Math.cos(am), (outward ? 1 : -1) * Math.sin(am)];
      pushQuad(
        to3d(pts2[i * 2]!, pts2[i * 2 + 1]!, wA),
        to3d(pts2[j * 2]!, pts2[j * 2 + 1]!, wA),
        to3d(pts2[j * 2]!, pts2[j * 2 + 1]!, wB),
        to3d(pts2[i * 2]!, pts2[i * 2 + 1]!, wB),
        rad, color,
      );
    }
  };
  addWall2d(outer, x1, x2, true);
  addWall2d(bore, x1, x2, false);
  for (let k = 0; k < boltCount; k++) {
    const [cx, cy] = holeCenters[k]!;
    for (let i = 0; i < HSEG; i++) {
      const j = (i + 1) % HSEG;
      const t0 = (2 * Math.PI * i) / HSEG, t1 = (2 * Math.PI * j) / HSEG;
      const tm = (2 * Math.PI * (i + 0.5)) / HSEG;
      const expect: V3 = [0, -Math.cos(tm), -Math.sin(tm)];
      pushQuad(
        to3d(cx + boltR * Math.cos(t0), cy + boltR * Math.sin(t0), x1),
        to3d(cx + boltR * Math.cos(t1), cy + boltR * Math.sin(t1), x1),
        to3d(cx + boltR * Math.cos(t1), cy + boltR * Math.sin(t1), x2),
        to3d(cx + boltR * Math.cos(t0), cy + boltR * Math.sin(t0), x2),
        expect, color,
      );
    }
  }
}

/** 沿 Z 拉伸任意 2D 闭合多边形（顶/底面 earcut + 周边侧壁） */
function extrudePolygonZ(pts: Array<[number, number]>, z1: number, z2: number, color: RGB) {
  const flat = pts.flat();
  const n = pts.length;
  const tri = earcut(flat, undefined, 2);
  for (let i = 0; i < tri.length; i += 3) {
    const p = (k: number, z: number): V3 => [pts[k]![0], pts[k]![1], z];
    pushTri(p(tri[i]!, z1), p(tri[i + 1]!, z1), p(tri[i + 2]!, z1), [0, 0, -1], color);
    pushTri(p(tri[i]!, z2), p(tri[i + 1]!, z2), p(tri[i + 2]!, z2), [0, 0, 1], color);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = pts[j]![0] - pts[i]![0], dy = pts[j]![1] - pts[i]![1];
    pushQuad([pts[i]![0], pts[i]![1], z1], [pts[j]![0], pts[j]![1], z1], [pts[j]![0], pts[j]![1], z2], [pts[i]![0], pts[i]![1], z2], [dy, -dx, 0], color);
  }
}

function stadium2d(xStart: number, xEnd: number, halfW: number, seg = 20): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const cxL = xStart + halfW, cxR = xEnd - halfW;
  for (let i = 0; i <= seg; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / seg;
    pts.push([cxL + halfW * Math.cos(a), halfW * Math.sin(a)]);
  }
  for (let i = 0; i <= seg; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / seg;
    pts.push([cxR + halfW * Math.cos(a), halfW * Math.sin(a)]);
  }
  return pts;
}

// ======================= 组装 DN65 球阀 =======================
// 1. 两端法兰（x ∈ [-145,-123] 与 [123,145]）+ RF 密封凸面（f=2.5）
addFlangeWithBolts(-145, -123, 92.5, 32.5, 72.5, 9, 4, CAST_BLUE);
addFlangeWithBolts(123, 145, 92.5, 32.5, 72.5, 9, 4, CAST_BLUE);
addFrustumTube("x", -147.5, -144.8, 61, 61, 32.5, 108, 0.021, STEEL); // RF 凸台外径 d=122
addFrustumTube("x", 144.8, 147.5, 61, 61, 32.5, 108, 0.037, STEEL);

// 2. 阀体中段（外 R=57 圆筒 + 中部对夹止口环）与两端阀颈锥管
addFrustumTube("x", -40, 40, 57, 57, 32.5, 128, 0.007, CAST_BLUE);
addFrustumTube("x", -6, 6, 61, 61, 32.5, 112, 0.019, CAST_BLUE);
addFrustumTube("x", -125, -38, 50, 56, 32.5, 96, 0.011, CAST_BLUE);
addFrustumTube("x", 38, 125, 56, 50, 32.5, 96, 0.023, CAST_BLUE);
// 法兰根部过渡小圆角台阶
addFrustumTube("x", -123.5, -116, 53, 53, 32.5, 88, 0.017, CAST_BLUE);
addFrustumTube("x", 116, 123.5, 53, 53, 32.5, 88, 0.031, CAST_BLUE);

// 3. 顶部阀杆座、方形支架法兰、阀颈、填料压盖六角螺母与阀杆
addSolidPrism("z", 38, 76, 25, 56, 0.037, CAST_BLUE);
{
  const sq: Array<[number, number]> = [];
  const R = 36, c = 10; // 72×72 切角方板，切角边长 10
  const corners: Array<[number, number]> = [[R - c, R], [-R + c, R], [-R, R - c], [-R, -R + c], [-R + c, -R], [R - c, -R], [R, -R + c], [R, R - c]];
  for (const p of corners) sq.push(p);
  extrudePolygonZ(sq, 76, 85, CAST_BLUE);
}
// 支架板四角紧固六角螺栓头
for (const [bx, by] of [[-25, -25], [25, -25], [25, 25], [-25, 25]] as const) {
  const hex: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = 0.2 + (2 * Math.PI * i) / 6;
    hex.push([bx + 5.8 * Math.cos(a), by + 5.8 * Math.sin(a)]);
  }
  extrudePolygonZ(hex, 84.6, 90.5, DARK_STEEL);
}
addSolidPrism("z", 84.5, 108, 15.5, 44, 0.051, STEEL);
addSolidPrism("z", 107.5, 116.5, 21, 6, Math.PI / 6, DARK_STEEL);
addSolidPrism("z", 116, 139.5, 9, 36, 0.061, STEEL);

// 4. 手柄（全开位置，与管道 X 轴平行）
{
  const plate: Array<[number, number]> = [[-21, -16], [21, -16], [24, -13], [24, 13], [21, 16], [-21, 16], [-24, 13], [-24, -13]];
  extrudePolygonZ(plate, 136.5, 141.5, DARK_STEEL); // 手柄限位压板
  extrudePolygonZ(stadium2d(-28, 134, 10.5, 24), 141, 147, ZINC); // 镀锌钢手柄杆
  extrudePolygonZ(stadium2d(56, 126, 13.5, 24), 139.2, 149.6, RED_GRIP); // 红色浸塑防滑套
}

// 5. 网格闭合流形自检（每条无向边恰有 2 条有向边且方向相反）
const vertMap = new Map<string, number>();
const vertList: V3[] = [];
const vid = (p: V3): number => {
  const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;
  let id = vertMap.get(key);
  if (id === undefined) { id = vertList.length; vertMap.set(key, id); vertList.push(p); }
  return id;
};
const undirected = new Map<string, number>();
const directed = new Map<string, number>();
for (const { tri: [a, b, c] } of tagged) {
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
if (badEdges > 0) throw new Error(`网格非闭合流形：异常边 ${badEdges}`);

const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
for (const p of vertList) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, p[k]!); max[k] = Math.max(max[k]!, p[k]!); }
const bbox: [number, number, number] = [
  Number((max[0] - min[0]).toFixed(2)),
  Number((max[1] - min[1]).toFixed(2)),
  Number((max[2] - min[2]).toFixed(2)),
];

// 6. 写二进制 STL 与分组 OBJ
const stl = Buffer.alloc(84 + rawTris.length * 50);
Buffer.from("UISUM DN65 PN16 flanged ball valve parametric (STL binary)").copy(stl, 0);
stl.writeUInt32LE(rawTris.length, 80);
rawTris.forEach(([a, b, c], i) => {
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

const objLines: string[] = ["# UISUM DN65 PN16 flanged ball valve (units: mm)"];
for (const p of vertList) objLines.push(`v ${p[0].toFixed(5)} ${p[1].toFixed(5)} ${p[2].toFixed(5)}`);
objLines.push("o dn65_ball_valve_body_and_handle");
for (const { tri: [a, b, c] } of tagged) {
  objLines.push(`f ${vid(a) + 1} ${vid(b) + 1} ${vid(c) + 1}`);
}
const objBuf = Buffer.from(`${objLines.join("\n")}\n`, "utf8");

mkdirSync(path.join(OUT_DIR, "sources"), { recursive: true });
mkdirSync(path.join(OUT_DIR, "previews"), { recursive: true });
writeFileSync(path.join(OUT_DIR, "sources", `${SLUG}.stl`), stl);
writeFileSync(path.join(OUT_DIR, "sources", `${SLUG}.obj`), objBuf);

// 7. 渲染 4 张 800×800 转台预览（2× 超采样抗锯齿 + Blinn-Phong 高光 + 柔和背景）
function renderView(azDeg: number, elDeg: number, name: string) {
  const OUT = 800, SS = 2, W = OUT * SS, H = OUT * SS;
  const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
  const dir: V3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const right: V3 = [-Math.sin(az), Math.cos(az), 0];
  const up: V3 = [
    dir[1] * right[2] - dir[2] * right[1],
    dir[2] * right[0] - dir[0] * right[2],
    dir[0] * right[1] - dir[1] * right[0],
  ];
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
  const rawProject = (p: V3): [number, number, number] => {
    const x = p[0] - cx, y = p[1] - cy, z = p[2] - cz;
    return [x * right[0] + y * right[1] + z * right[2], x * up[0] + y * up[1] + z * up[2], x * dir[0] + y * dir[1] + z * dir[2]];
  };
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const p of vertList) {
    const [u, v] = rawProject(p);
    uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
    vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
  }
  const scale = (W * 0.8) / Math.max(uMax - uMin, vMax - vMin);
  const uc = (uMin + uMax) / 2, vc = (vMin + vMax) / 2;
  const project = (p: V3): [number, number, number] => {
    const [u, v, d] = rawProject(p);
    return [W / 2 + (u - uc) * scale, H / 2 - (v - vc) * scale, d];
  };

  const buf = new Uint8Array(W * H * 3);
  const zbuf = new Float64Array(W * H).fill(-Infinity);
  const bgCy = H * 0.68;
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const br = 249 - 14 * t, bg = 251 - 11 * t, bb = 254 - 5 * t;
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W * 0.36), dy = (y - bgCy) / (H * 0.16);
      const shadow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy)) * 0.1;
      const idx = (y * W + x) * 3;
      buf[idx] = Math.round(br * (1 - shadow));
      buf[idx + 1] = Math.round(bg * (1 - shadow));
      buf[idx + 2] = Math.round(bb * (1 - shadow));
    }
  }

  const lights = [
    { d: [0.32, 0.38, 0.87] as V3, w: 0.66 },
    { d: [-0.65, -0.3, 0.7] as V3, w: 0.26 },
  ].map((l) => ({ d: (() => { const n = Math.hypot(...l.d); return [l.d[0] / n, l.d[1] / n, l.d[2] / n] as V3; })(), w: l.w }));
  const toCam = (v: V3): V3 => [
    v[0] * right[0] + v[1] * right[1] + v[2] * right[2],
    v[0] * up[0] + v[1] * up[1] + v[2] * up[2],
    v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2],
  ];

  for (const { tri: [a, b, c], color: base } of tagged) {
    const pa = project(a), pb = project(b), pc = project(c);
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (Math.abs(area) < 1e-6) continue;
    const nWorld: V3 = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const nl = Math.hypot(...nWorld) || 1;
    const nc = toCam([nWorld[0] / nl, nWorld[1] / nl, nWorld[2] / nl]);
    if (nc[2] <= 0.001) continue;

    let diff = 0.22, spec = 0;
    for (const l of lights) {
      const lc = toCam(l.d);
      const ndotl = Math.max(0, nc[0] * lc[0] + nc[1] * lc[1] + nc[2] * lc[2]);
      diff += l.w * ndotl;
      const hx = lc[0], hy = lc[1], hz = lc[2] + 1;
      const hl = Math.hypot(hx, hy, hz) || 1;
      spec += l.w * Math.pow(Math.max(0, (nc[0] * hx + nc[1] * hy + nc[2] * hz) / hl), 42) * 0.42;
    }
    const r = Math.round(Math.min(255, base[0] * diff + 255 * spec));
    const g = Math.round(Math.min(255, base[1] * diff + 255 * spec));
    const bl = Math.round(Math.min(255, base[2] * diff + 255 * spec));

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
        if (z > zbuf[idx]!) { zbuf[idx] = z; buf[idx * 3] = r; buf[idx * 3 + 1] = g; buf[idx * 3 + 2] = bl; }
      }
    }
  }

  // 2× 盒式滤波降采样到 800×800 RGB
  const outBuf = Buffer.alloc(OUT * OUT * 3);
  for (let y = 0; y < OUT; y++) {
    for (let x = 0; x < OUT; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const s = buf[(2 * y * W + 2 * x) * 3 + ch]! + buf[(2 * y * W + 2 * x + 1) * 3 + ch]!
          + buf[((2 * y + 1) * W + 2 * x) * 3 + ch]! + buf[((2 * y + 1) * W + 2 * x + 1) * 3 + ch]!;
        outBuf[(y * OUT + x) * 3 + ch] = Math.round(s / 4);
      }
    }
  }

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
  const raw = Buffer.alloc(OUT * (1 + OUT * 3));
  for (let y = 0; y < OUT; y++) {
    const rowStart = y * (1 + OUT * 3);
    raw[rowStart] = 0;
    outBuf.copy(raw, rowStart + 1, y * OUT * 3, (y + 1) * OUT * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(OUT, 0); ihdr.writeUInt32BE(OUT, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  const tmpPng = path.join(OUT_DIR, `previews/${name}.png`);
  const outWebp = path.join(OUT_DIR, `previews/${name}.webp`);
  writeFileSync(tmpPng, png);
  execFileSync("cwebp", ["-quiet", "-q", "86", tmpPng, "-o", outWebp]);
  rmSync(tmpPng);
}

renderView(32, 25, "turntable_1");
renderView(88, 9, "turntable_2");
renderView(-38, 24, "turntable_3");
renderView(16, 62, "turntable_4");

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const turntableMeta = [1, 2, 3, 4].map((i) => {
  const file = `previews/turntable_${i}.webp`;
  const data = readFileSync(path.join(OUT_DIR, file));
  const dims = imageSize(data);
  return { file, width: dims.width ?? 0, height: dims.height ?? 0, bytes: data.length };
});

const meta = {
  schema_version: 1,
  title: "DN65 PN16 法兰球阀 Q41F 手动球阀 3D 模型（STL + OBJ）",
  summary:
    "按 DN65 PN16 法兰球阀（Q41F 类手动软密封球阀）常规构型参数化建模：公称通径 DN65，全通径流道内径 65 mm，" +
    "法兰外径 D=185 mm、螺栓孔中心圆 K=145 mm、4-φ18 mm 螺栓通孔（45° 跨中布置，配 M16）、法兰厚度 C=22 mm、" +
    "RF 突面外径 d=122 mm，结构长度（法兰密封面间距）L=295 mm（法兰本体端面间距 290 mm，含 2.5 mm RF 凸台）。" +
    "顶部含切角方形支架法兰、六角填料压盖、阀杆与限位压板；手柄为全开状态（与流道平行），带红色浸塑防滑套。" +
    `整体包围盒 ${bbox[0]} × ${bbox[1]} × ${bbox[2]} mm，单位 mm；STL 与 OBJ 同源几何，适用于管路装配示意、空间布置与选型参考（非加工制造依据）。`,
  kind: "3d",
  source: {
    statement: "自产参数化解析建模，尺寸参考公开法兰与结构长度标准系列（GB/T 9119 / HG/T 20592 PN16 DN65、GB/T 12221）与通用工业球阀构型，非第三方模型搬运",
    origin: "self",
    author: "UISUM",
  },
  license: {
    statement: "CC0-1.0 公有领域奉献（公开标准尺寸与自主参数化建模）",
    spdx: "CC0-1.0",
    attribution_required: false,
  },
  formats: [
    {
      format: "stl",
      file: `sources/${SLUG}.stl`,
      software: "UISUM Parametric CAD (TypeScript mesh kernel)",
      software_version: "1.0.0",
    },
    {
      format: "obj",
      file: `sources/${SLUG}.obj`,
      software: "UISUM Parametric CAD (TypeScript mesh kernel)",
      software_version: "1.0.0",
    },
  ],
  units: "mm",
  geometry: {
    poly_count: rawTris.length,
    bbox,
    is_watertight: true,
    is_printable: true,
  },
  classification: {
    categories: ["mechanical/valves"],
    tags: ["球阀", "法兰球阀", "DN65", "PN16", "Q41F", "阀门", "GB/T12221", "stl", "obj"],
  },
  previews: { turntable: turntableMeta },
};

writeFileSync(path.join(OUT_DIR, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

console.log(`DN65 球阀生成完成：${OUT_DIR}`);
console.log(` - 面数：${rawTris.length}，包围盒：${bbox.join(" × ")} mm，水密流形自检通过（异常边 0）`);
console.log(` - STL ${(stl.length / 1024).toFixed(1)} KB，OBJ ${(objBuf.length / 1024).toFixed(1)} KB，SHA-256(STL)=${sha256(stl).slice(0, 16)}…`);
console.log(` - 预览 WebP 尺寸/大小：${turntableMeta.map((t) => `${t.width}×${t.height}/${(t.bytes / 1024).toFixed(1)}KB`).join(", ")}`);
