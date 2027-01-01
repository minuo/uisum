/**
 * 轻量参数化 CAD 网格工具（TypeScript + earcut）
 * 用于生成解析精确、逐边配对水密的 STL 标准件模型与 4 视角 WebP 转台预览图。
 * 纯几何内核，不依赖第三方建模软件。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import earcut from "earcut";

export type V2 = [number, number];
export type V3 = [number, number, number];
export type Tri = [V3, V3, V3];

export function circle(cx: number, cy: number, r: number, seg: number, phase = 0): V2[] {
  const pts: V2[] = [];
  for (let i = 0; i < seg; i++) {
    const a = phase + (2 * Math.PI * i) / seg;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

export function polygon(points: V2[]): V2[] {
  return points.map(([x, y]) => [x, y] as V2);
}

function orientTriangle(a: V3, b: V3, c: V3, expectDir: V3): Tri {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * expectDir[0] + ny * expectDir[1] + nz * expectDir[2] < 0) return [a, c, b];
  return [a, b, c];
}

function signedArea2D(pts: V2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[(i + 1) % pts.length]!;
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/**
 * 绕 z 轴回转体解析体积（mm³）：V = π·Σ (z1−z0)·(r0²+r0·r1+r1²)/3（取绝对值，方向不敏感）。
 * 仅用于截面位于 r>0 且无自交的简单多边形；返回连续圆截面理论值（网格按 seg 多边形化略有离散误差）。
 */
export function revolvedRingVolumeMm3(profile: V2[]): number {
  let sum = 0;
  for (let i = 0; i < profile.length; i++) {
    const [r0, z0] = profile[i]!;
    const [r1, z1] = profile[(i + 1) % profile.length]!;
    sum += (z1 - z0) * (r0 * r0 + r0 * r1 + r1 * r1);
  }
  return Math.abs((Math.PI * sum) / 3);
}

export class MeshBuilder {
  readonly tris: Tri[] = [];

  /** 在映射平面 add(a*u + b*v) 上对带洞多边形三角化，normal 为期望外法向。 */
  addPlanar(outer: V2[], holes: V2[][], to3d: (p: V2) => V3, normal: V3): void {
    const all: number[] = [];
    for (const p of outer) all.push(p[0], p[1]);
    const holeIdx: number[] = [];
    for (const h of holes) {
      holeIdx.push(all.length / 2);
      for (const p of h) all.push(p[0], p[1]);
    }
    const idx = earcut(all, holeIdx, 2);
    const at = (i: number): V3 => to3d([all[i * 2]!, all[i * 2 + 1]!]);
    for (let i = 0; i < idx.length; i += 3) {
      this.tris.push(orientTriangle(at(idx[i]!), at(idx[i + 1]!), at(idx[i + 2]!), normal));
    }
  }

  /** 连接上下两层多边形外壁（pts 与平面三角化共用同一数组，确保顶点逐一重合）。 */
  addExtrudeWall(pts: V2[], z0: number, z1: number, outward: boolean): void {
    const winding = signedArea2D(pts) >= 0 ? 1 : -1;
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i]!;
      const p1 = pts[(i + 1) % pts.length]!;
      const tx = p1[0] - p0[0], ty = p1[1] - p0[1];
      const nSign = (outward ? 1 : -1) * winding;
      const expN: V3 = [ty * nSign, -tx * nSign, 0];
      const a0: V3 = [p0[0], p0[1], z0], b0: V3 = [p1[0], p1[1], z0];
      const a1: V3 = [p0[0], p0[1], z1], b1: V3 = [p1[0], p1[1], z1];
      this.tris.push(orientTriangle(a0, b0, b1, expN));
      this.tris.push(orientTriangle(a0, b1, a1, expN));
    }
  }

  /** 直拉伸带洞棱柱/圆柱体（z0 底面 → z1 顶面）。 */
  addPrism(outer: V2[], holes: V2[][], z0: number, z1: number): void {
    const atZ = (z: number) => (p: V2): V3 => [p[0], p[1], z];
    this.addPlanar(outer, holes, atZ(z0), [0, 0, -1]);
    this.addPlanar(outer, holes, atZ(z1), [0, 0, 1]);
    this.addExtrudeWall(outer, z0, z1, true);
    for (const h of holes) this.addExtrudeWall(h, z0, z1, false);
  }

  /** 在 z=0..C 环形底座上叠加 z=C..H 的环形凸台（共边环面自动挖空凸台 footprint）。 */
  addSteppedRing(outerR: number, boreR: number, bossR: number, extraHoles: V2[][], C: number, H: number, segOuter: number, segBoss: number): void {
    const outer = circle(0, 0, outerR, segOuter);
    const bore = circle(0, 0, boreR, segOuter);
    const boss = circle(0, 0, bossR, segBoss);
    const holes = extraHoles;
    this.addPlanar(outer, [bore, ...holes], (p) => [p[0], p[1], 0], [0, 0, -1]);
    this.addPlanar(outer, [boss, ...holes], (p) => [p[0], p[1], C], [0, 0, 1]);
    this.addPlanar(boss, [bore], (p) => [p[0], p[1], H], [0, 0, 1]);
    this.addExtrudeWall(outer, 0, C, true);
    this.addExtrudeWall(boss, C, H, true);
    this.addExtrudeWall(bore, 0, H, false);
    for (const h of holes) {
      this.addExtrudeWall(h, 0, C, false);
    }
  }

  /** 90° 圆环弯管（长半径弯头）：弯曲半径 R，外径 OD、内径 ID。 */
  addElbow(R: number, OD: number, ID: number, arcSeg = 48, ringSeg = 72): void {
    const Ro = OD / 2, Ri = ID / 2;
    const cross2d = (r: number): V2[] => {
      const out: V2[] = [];
      for (let i = 0; i < ringSeg; i++) {
        const a = (2 * Math.PI * i) / ringSeg;
        out.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      return out;
    };
    const outer2 = cross2d(Ro), inner2 = cross2d(Ri);
    // θ 从 0 到 π/2：圆心在原点，起点 C(0)=(R,0,0)，切向 +y；终点 C(π/2)=(0,R,0)，切向 -x
    const to3dAt = (theta: number, p: V2): V3 => {
      const ct = Math.cos(theta), st = Math.sin(theta);
      const erx = ct, ery = st; // 径向单位向量（离开弯曲中心）
      // p = (x=径向分量, y=轴向z分量)
      return [R * ct + p[0] * erx, R * st + p[0] * ery, p[1]];
    };

    // 两端平面环面封口（外圆 + 内孔）
    this.addPlanar(outer2, [inner2], (p) => to3dAt(0, p), [0, -1, 0]);
    this.addPlanar(outer2, [inner2], (p) => to3dAt(Math.PI / 2, p), [-1, 0, 0]);

    for (let j = 0; j < arcSeg; j++) {
      const t0 = (Math.PI / 2) * (j / arcSeg);
      const t1 = (Math.PI / 2) * ((j + 1) / arcSeg);
      for (let i = 0; i < ringSeg; i++) {
        const i1 = (i + 1) % ringSeg;
        const amid = (2 * Math.PI * (i + 0.5)) / ringSeg;
        const tmid = (t0 + t1) / 2;
        const radDir: V3 = [Math.cos(amid) * Math.cos(tmid), Math.cos(amid) * Math.sin(tmid), Math.sin(amid)];

        // 外壁
        const oa0 = to3dAt(t0, outer2[i]!), oa1 = to3dAt(t0, outer2[i1]!);
        const ob0 = to3dAt(t1, outer2[i]!), ob1 = to3dAt(t1, outer2[i1]!);
        this.tris.push(orientTriangle(oa0, ob0, ob1, radDir));
        this.tris.push(orientTriangle(oa0, ob1, oa1, radDir));

        // 内壁（法向指向管腔中心）
        const neg: V3 = [-radDir[0], -radDir[1], -radDir[2]];
        const ia0 = to3dAt(t0, inner2[i]!), ia1 = to3dAt(t0, inner2[i1]!);
        const ib0 = to3dAt(t1, inner2[i]!), ib1 = to3dAt(t1, inner2[i1]!);
        this.tris.push(orientTriangle(ia0, ib0, ib1, neg));
        this.tris.push(orientTriangle(ia0, ib1, ia1, neg));
      }
    }
  }

  /**
   * 绕 z 轴回转截面（r-z 平面简单闭合多边形，全部 r>0）生成封闭水密环面壳体。
   * 相邻截面段共用同一极角顶点坐标保证逐边配对；自动校正截面为 CCW 并按边外法向 (dz,-dr) 定向。
   * 可在同一 MeshBuilder 多次调用叠加互不重叠的多个壳体（如轴承内圈与外圈）。
   */
  addRevolvedRing(profile: V2[], seg = 120): void {
    if (profile.length < 3) throw new Error("回转截面至少需要 3 个顶点");
    if (!Number.isInteger(seg) || seg < 8) throw new Error(`回转分段数 seg 须为 ≥8 的整数（当前 ${seg}）`);
    for (const [r] of profile) {
      if (!Number.isFinite(r) || r <= 0) throw new Error(`回转截面半径必须为正数（当前 r=${r}）`);
    }
    const pts: V2[] = (signedArea2D(profile) >= 0 ? profile : [...profile].reverse()).map((p) => [p[0], p[1]] as V2);
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p0 = pts[i]!, p1 = pts[(i + 1) % n]!;
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-9) throw new Error(`回转截面存在重复相邻顶点（索引 ${i}）`);
    }
    if (Math.abs(signedArea2D(pts)) < 1e-9) throw new Error("回转截面面积为零");
    const pointAt = (r: number, z: number, a: number): V3 => [r * Math.cos(a), r * Math.sin(a), z];
    for (let j = 0; j < seg; j++) {
      const a0 = (2 * Math.PI * j) / seg;
      const a1 = (2 * Math.PI * (j + 1)) / seg;
      const am = (a0 + a1) / 2;
      const cm = Math.cos(am), sm = Math.sin(am);
      for (let i = 0; i < n; i++) {
        const [r0, z0] = pts[i]!;
        const [r1, z1] = pts[(i + 1) % n]!;
        const dr = r1 - r0, dz = z1 - z0;
        const len = Math.hypot(dr, dz);
        const expN: V3 = [(dz / len) * cm, (dz / len) * sm, -dr / len];
        const A0 = pointAt(r0, z0, a0), A1 = pointAt(r0, z0, a1);
        const B0 = pointAt(r1, z1, a0), B1 = pointAt(r1, z1, a1);
        this.tris.push(orientTriangle(A0, B0, B1, expN));
        this.tris.push(orientTriangle(A0, B1, A1, expN));
      }
    }
  }

  /**
   * 均匀螺旋管扫掠（圆柱螺旋弹簧体）：簧丝中心沿中径 coilR 的圆柱螺旋线从 z0 匀节距上升 turns 圈至 z1，
   * 每圈 ringsPerTurn 个截面环、每环 wireSeg 边正多边形截面（顶点位于簧丝半径 wireR 上）。
   * 截面框架取径向单位向量 r̂=(cosθ,sinθ,0)（与螺旋切向天然正交）与 binormal=T×r̂，保证截面始终垂直于簧丝轴线；
   * 相邻环逐边配对连接，两端以垂直于簧丝轴线的平面扇形收口，水密流形。
   */
  addHelixSweep(coilR: number, wireR: number, z0: number, z1: number, turns: number, ringsPerTurn = 24, wireSeg = 16): void {
    for (const [k, v] of [["coilR", coilR], ["wireR", wireR], ["turns", turns]] as const) {
      if (!Number.isFinite(v) || v <= 0) throw new Error(`螺旋扫掠参数 ${k} 必须为正有限数（当前 ${v}）`);
    }
    if (z1 <= z0) throw new Error(`螺旋扫掠 z1 必须大于 z0（当前 ${z0} → ${z1}）`);
    if (!Number.isInteger(ringsPerTurn) || ringsPerTurn < 8) throw new Error(`ringsPerTurn 须为 ≥8 的整数（当前 ${ringsPerTurn}）`);
    if (!Number.isInteger(wireSeg) || wireSeg < 8) throw new Error(`wireSeg 须为 ≥8 的整数（当前 ${wireSeg}）`);
    const totalRings = Math.round(turns * ringsPerTurn);
    const rise = z1 - z0;
    const ringAt = (k: number): { center: V3; pts: V3[]; tangent: V3 } => {
      const theta = (2 * Math.PI * k) / ringsPerTurn;
      const cz = z0 + (rise * k) / totalRings;
      const center: V3 = [coilR * Math.cos(theta), coilR * Math.sin(theta), cz];
      const tz = rise / (2 * Math.PI * turns);
      const tangent: V3 = [-coilR * Math.sin(theta), coilR * Math.cos(theta), tz];
      const rx = Math.cos(theta), ry = Math.sin(theta);
      // binormal = T × r̂（归一化），与 r̂、T 构成截面正交基
      const tl = Math.hypot(tangent[0], tangent[1], tangent[2]);
      let bx = (tangent[1] * 0 - tangent[2] * ry) / tl;
      let by = (tangent[2] * rx - tangent[0] * 0) / tl;
      let bz = (tangent[0] * ry - tangent[1] * rx) / tl;
      const bn = Math.hypot(bx, by, bz);
      bx /= bn; by /= bn; bz /= bn;
      const pts: V3[] = [];
      for (let i = 0; i < wireSeg; i++) {
        const a = (2 * Math.PI * i) / wireSeg;
        const ca = Math.cos(a), sa = Math.sin(a);
        pts.push([
          center[0] + wireR * (ca * rx + sa * bx),
          center[1] + wireR * (ca * ry + sa * by),
          center[2] + wireR * (sa * bz),
        ]);
      }
      return { center, pts, tangent };
    };
    let prev = ringAt(0);
    for (let k = 1; k <= totalRings; k++) {
      const cur = ringAt(k);
      for (let i = 0; i < wireSeg; i++) {
        const j = (i + 1) % wireSeg;
        const a = prev.pts[i]!, b = prev.pts[j]!, c = cur.pts[j]!, d = cur.pts[i]!;
        const exp: V3 = [
          (a[0] + b[0] + c[0] + d[0]) / 4 - (prev.center[0] + cur.center[0]) / 2,
          (a[1] + b[1] + c[1] + d[1]) / 4 - (prev.center[1] + cur.center[1]) / 2,
          (a[2] + b[2] + c[2] + d[2]) / 4 - (prev.center[2] + cur.center[2]) / 2,
        ];
        this.tris.push(orientTriangle(a, b, c, exp));
        this.tris.push(orientTriangle(a, c, d, exp));
      }
      prev = cur;
    }
    // 两端平口扇形盖（外法向沿簧丝切向）
    const start = ringAt(0);
    const end = ringAt(totalRings);
    const t0 = start.tangent, t1 = end.tangent;
    const n0: V3 = [-t0[0], -t0[1], -t0[2]];
    const n1: V3 = [t1[0], t1[1], t1[2]];
    for (let i = 0; i < wireSeg; i++) {
      const j = (i + 1) % wireSeg;
      this.tris.push(orientTriangle(start.center, start.pts[i]!, start.pts[j]!, n0));
      this.tris.push(orientTriangle(end.center, end.pts[j]!, end.pts[i]!, n1));
    }
  }

  /** 水密流形自检 + 有向体积 + 包围盒。非闭合流形或体积非正立即抛错。 */
  inspect(): { volumeMm3: number; bbox: [number, number, number]; min: V3; max: V3; polyCount: number } {
    const vertMap = new Map<string, number>();
    const vid = (p: V3): number => {
      const key = `${Math.round(p[0] * 10000)},${Math.round(p[1] * 10000)},${Math.round(p[2] * 10000)}`;
      let id = vertMap.get(key);
      if (id === undefined) {
        id = vertMap.size;
        vertMap.set(key, id);
      }
      return id;
    };
    const undirected = new Map<string, number>();
    const directed = new Map<string, number>();
    for (const [a, b, c] of this.tris) {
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
    let bad = 0;
    for (const n of undirected.values()) if (n !== 2) bad++;
    for (const [k, n] of directed) {
      const [u, v] = k.split("->").map(Number);
      if ((directed.get(`${v}->${u}`) ?? 0) !== n) bad++;
    }
    if (bad > 0) throw new Error(`网格非水密流形：异常边 ${bad}`);

    let vol = 0;
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    for (const [a, b, c] of this.tris) {
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      for (const p of [a, b, c]) {
        for (const k of [0, 1, 2] as const) { min[k] = Math.min(min[k], p[k]!); max[k] = Math.max(max[k], p[k]!); }
      }
    }
    if (vol <= 0) throw new Error(`网格有向体积异常：${vol}（法向可能整体翻转）`);
    return {
      volumeMm3: vol,
      bbox: [Number((max[0] - min[0]).toFixed(4)), Number((max[1] - min[1]).toFixed(4)), Number((max[2] - min[2]).toFixed(4))],
      min,
      max,
      polyCount: this.tris.length,
    };
  }

  toBinaryStl(header: string): Buffer {
    const stl = Buffer.alloc(84 + this.tris.length * 50);
    Buffer.from(header).subarray(0, 80).copy(stl, 0);
    stl.writeUInt32LE(this.tris.length, 80);
    this.tris.forEach(([a, b, c], i) => {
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
    return stl;
  }

  /** 渲染 4 个 HQ 转台视角并调用 cwebp 输出 WebP（默认 1200×1200 / 2× SSAA / 主体占比 0.82）。 */
  renderTurntable(outDir: string, info: { min: V3; max: V3 }, options?: TurntableOptions): void {
    renderTurntableFromTriangles(this.tris, info, outDir, options);
  }
}

export type TurntableTheme = "steel" | "slate" | "warm" | "white";

export interface TurntableOptions {
  /** 输出边长（正方形），默认 1200（淘宝主图推荐尺寸） */
  size?: number;
  /** SSAA 超采样倍数（1–4），默认 2 */
  ssaa?: number;
  /** 主体占画布比例（0.3–0.95）；默认 0.82（主图 75%–85%），白底图位默认 0.74（65%–80%） */
  fill?: number;
  /** 配色主题，默认 steel；white 为纯白底图位主题 */
  theme?: TurntableTheme;
  /** 白底图位开关：true 时强制背景 RGB(255,255,255)，未显式指定 fill 时自动取 0.74 */
  whiteBackground?: boolean;
}

interface TurntablePalette {
  base: RGB; sky: RGB; ground: RGB; bgTop: RGB; bgBottom: RGB; key: RGB; fill: RGB;
}

type RGB = [number, number, number];

const TURNTABLE_THEMES: Record<TurntableTheme, TurntablePalette> = {
  steel: {
    base: [168, 182, 200], sky: [226, 236, 248], ground: [96, 108, 126],
    bgTop: [250, 252, 255], bgBottom: [232, 238, 246], key: [255, 248, 238], fill: [176, 204, 240],
  },
  slate: {
    base: [112, 134, 162], sky: [205, 222, 242], ground: [66, 78, 96],
    bgTop: [248, 250, 253], bgBottom: [226, 233, 243], key: [255, 246, 232], fill: [160, 198, 240],
  },
  warm: {
    base: [212, 196, 176], sky: [248, 238, 224], ground: [136, 118, 102],
    bgTop: [253, 251, 248], bgBottom: [238, 232, 224], key: [255, 246, 220], fill: [200, 218, 245],
  },
  // 淘宝白底图位：纯白 RGB(255,255,255)、无文字水印，主体沿用 steel 光照保证轮廓对比
  white: {
    base: [168, 182, 200], sky: [226, 236, 248], ground: [96, 108, 126],
    bgTop: [255, 255, 255], bgBottom: [255, 255, 255], key: [255, 248, 238], fill: [176, 204, 240],
  },
};

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const byte of b) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(W: number, H: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const rs = y * (1 + W * 3);
    raw[rs] = 0;
    for (let x = 0; x < W; x++) {
      const s = (y * W + x) * 3, d = rs + 1 + x * 3;
      raw[d] = rgb[s]!; raw[d + 1] = rgb[s + 1]!; raw[d + 2] = rgb[s + 2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function resolveTurntableOptions(options: TurntableOptions): {
  size: number; ssaa: number; fill: number; palette: TurntablePalette;
} {
  const size = options.size ?? 1200;
  const ssaa = options.ssaa ?? 2;
  const themeName = options.theme ?? "steel";
  const palette = TURNTABLE_THEMES[themeName];
  if (!palette) throw new Error(`未知转台主题：${themeName}`);
  if (!Number.isInteger(size) || size < 100 || size > 2400) throw new Error(`转台输出尺寸须为 100–2400 整数（当前 ${size}）`);
  if (!Number.isInteger(ssaa) || ssaa < 1 || ssaa > 4) throw new Error(`SSAA 倍数须为 1–4 整数（当前 ${ssaa}）`);
  const white = options.whiteBackground === true || themeName === "white";
  const fill = options.fill ?? (white ? 0.74 : 0.82);
  if (!Number.isFinite(fill) || fill <= 0.3 || fill > 0.95) throw new Error(`主体占比 fill 须在 (0.3, 0.95]（当前 ${fill}）`);
  return {
    size, ssaa, fill,
    palette: white ? { ...palette, bgTop: [255, 255, 255], bgBottom: [255, 255, 255] } : palette,
  };
}

/** 从三角网格直接渲染 4 个 HQ 转台视角（供 MeshBuilder 与外部 STL 网格复用）。 */
export function renderTurntableFromTriangles(
  tris: Tri[],
  info: { min: V3; max: V3 },
  outDir: string,
  options: TurntableOptions = {},
): void {
  const { size, ssaa, fill, palette } = resolveTurntableOptions(options);
  const views: Array<[number, number, string]> = [
    [35, 36, "turntable_1"],
    [0, 89.5, "turntable_2"],
    [215, -40, "turntable_3"],
    [-60, 14, "turntable_4"],
  ];
  for (const [azDeg, elDeg, name] of views) {
    renderOne(tris, info, outDir, azDeg, elDeg, name, size, ssaa, fill, palette);
  }
}

function dot(a: V3, b: V3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm(v: V3): V3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function clamp(v: number): number { return Math.max(0, Math.min(255, Math.round(v))); }

function renderOne(
  tris: Tri[], info: { min: V3; max: V3 }, outDir: string,
  azDeg: number, elDeg: number, name: string,
  W: number, S: number, fillRatio: number, theme: TurntablePalette,
): void {
  const H = W, SW = W * S, SH = H * S;
  const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
  const dir: V3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const right: V3 = [-Math.sin(az), Math.cos(az), 0];
  const up: V3 = [
    dir[1] * right[2] - dir[2] * right[1],
    dir[2] * right[0] - dir[0] * right[2],
    dir[0] * right[1] - dir[1] * right[0],
  ];
  const cx = (info.min[0] + info.max[0]) / 2, cy = (info.min[1] + info.max[1]) / 2, cz = (info.min[2] + info.max[2]) / 2;
  // 第一遍：按相机正交基求实际投影包围盒，保证每个视角主体占比一致且不裁切
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (const tri of tris) for (const p of tri) {
    const x = p[0] - cx, y = p[1] - cy, z = p[2] - cz;
    const u = x * right[0] + y * right[1] + z * right[2];
    const v = x * up[0] + y * up[1] + z * up[2];
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const maxProj = Math.max(uMax - uMin, vMax - vMin, 1e-6);
  const scale = ((W * fillRatio) / maxProj) * S;
  const uc = (uMin + uMax) / 2, vc = (vMin + vMax) / 2;
  const project = (p: V3): [number, number, number] => {
    const x = p[0] - cx, y = p[1] - cy, z = p[2] - cz;
    return [
      SW / 2 + (x * right[0] + y * right[1] + z * right[2] - uc) * scale,
      SH / 2 - (x * up[0] + y * up[1] + z * up[2] - vc) * scale,
      x * dir[0] + y * dir[1] + z * dir[2],
    ];
  };

  const buf = new Float32Array(SW * SH * 3);
  const zbuf = new Float64Array(SW * SH).fill(-Infinity);
  for (let y = 0; y < SH; y++) {
    const t = y / (SH - 1);
    const r = theme.bgTop[0] + (theme.bgBottom[0] - theme.bgTop[0]) * t;
    const g = theme.bgTop[1] + (theme.bgBottom[1] - theme.bgTop[1]) * t;
    const b = theme.bgTop[2] + (theme.bgBottom[2] - theme.bgTop[2]) * t;
    for (let x = 0; x < SW; x++) {
      const i = (y * SW + x) * 3;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
    }
  }

  const key = norm([0.42, 0.48, 0.82]);
  const fill = norm([-0.62, -0.38, 0.68]);
  const rim = norm([-0.25, 0.55, -0.35]);
  const keyC = theme.key.map((v) => v / 255) as V3;
  const fillC = theme.fill.map((v) => v / 255) as V3;
  const skyC = theme.sky.map((v) => v / 255) as V3;
  const groundC = theme.ground.map((v) => v / 255) as V3;

  for (const [a, b, c] of tris) {
    const pa = project(a), pb = project(b), pc = project(c);
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (Math.abs(area) < 1e-9) continue;
    const nWorld: V3 = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const nl = Math.hypot(nWorld[0], nWorld[1], nWorld[2]) || 1;
    const n: V3 = [
      (nWorld[0] * right[0] + nWorld[1] * right[1] + nWorld[2] * right[2]) / nl,
      (nWorld[0] * up[0] + nWorld[1] * up[1] + nWorld[2] * up[2]) / nl,
      (nWorld[0] * dir[0] + nWorld[1] * dir[1] + nWorld[2] * dir[2]) / nl,
    ];
    if (n[2] <= 0.001) continue;

    // 半球环境光（按世界法线 z 插值天空/地面色）
    const hemi = (nWorld[2] / nl + 1) * 0.5;
    const kd = Math.max(0, dot(n, key)) * 0.78;
    const fd = Math.max(0, dot(n, fill)) * 0.28;
    const rd = Math.max(0, dot(n, rim)) * 0.20;
    const shade = 0.14 + 0.22 * hemi + 0.62 * kd + 0.20 * fd + 0.14 * rd;
    const cr = theme.base[0] * shade, cg = theme.base[1] * shade, cb = theme.base[2] * shade;
    const r = cr * (0.62 * keyC[0] + 0.24 * skyC[0] + 0.14 * fillC[0]) + 10 * kd * keyC[0] + 8 * rd;
    const g = cg * (0.62 * keyC[1] + 0.24 * skyC[1] + 0.14 * fillC[1]) + 10 * kd * keyC[1] + 8 * rd;
    const bl = cb * (0.62 * keyC[2] + 0.24 * skyC[2] + 0.14 * fillC[2]) + 10 * kd * keyC[2] + 10 * rd;
    const gr = (1 - hemi) * groundC[0] * 0.10 * theme.base[0];
    const gg = (1 - hemi) * groundC[1] * 0.10 * theme.base[1];
    const gb = (1 - hemi) * groundC[2] * 0.10 * theme.base[2];
    const col: RGB = [r + gr, g + gg, bl + gb];

    const minX = Math.max(0, Math.floor(Math.min(pa[0], pb[0], pc[0])));
    const maxX = Math.min(SW - 1, Math.ceil(Math.max(pa[0], pb[0], pc[0])));
    const minY = Math.max(0, Math.floor(Math.min(pa[1], pb[1], pc[1])));
    const maxY = Math.min(SH - 1, Math.ceil(Math.max(pa[1], pb[1], pc[1])));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py2 = y + 0.5;
        const w0 = ((pb[0] - px) * (pc[1] - py2) - (pb[1] - py2) * (pc[0] - px)) / area;
        const w1 = ((pc[0] - px) * (pa[1] - py2) - (pc[1] - py2) * (pa[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
        const z = w0 * pa[2] + w1 * pb[2] + w2 * pc[2];
        const idx = y * SW + x;
        if (z > zbuf[idx]!) {
          zbuf[idx] = z;
          buf[idx * 3] = col[0]; buf[idx * 3 + 1] = col[1]; buf[idx * 3 + 2] = col[2];
        }
      }
    }
  }

  // box 下采样到 W×H，并记录每像素最近深度用于折边描线
  const out = new Uint8Array(W * H * 3);
  const zout = new Float32Array(W * H).fill(Infinity);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, zmin = -Infinity;
      for (let dy = 0; dy < S; dy++) {
        for (let dx = 0; dx < S; dx++) {
          const idx = (y * S + dy) * SW + x * S + dx;
          const i = idx * 3;
          r += buf[i]!; g += buf[i + 1]!; b += buf[i + 2]!;
          if (zbuf[idx]! > zmin) zmin = zbuf[idx]!;
        }
      }
      const n = S * S, o = (y * W + x) * 3;
      out[o] = clamp(r / n); out[o + 1] = clamp(g / n); out[o + 2] = clamp(b / n);
      zout[y * W + x] = zmin;
    }
  }
  // 深度不连续处压暗（轮廓/折边增强），阈值约为 1.5 个输出像素对应的世界距离
  const edgeZ = (maxProj / (W * fillRatio)) * 1.5;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x, z = zout[idx]!;
      if (z === -Infinity) continue;
      const zr = x + 1 < W ? zout[idx + 1]! : -Infinity;
      const zd = y + 1 < H ? zout[idx + W]! : -Infinity;
      if ((zr !== -Infinity && Math.abs(z - zr) > edgeZ) || (zd !== -Infinity && Math.abs(z - zd) > edgeZ)) {
        const o = idx * 3;
        out[o] = clamp(out[o]! * 0.72);
        out[o + 1] = clamp(out[o + 1]! * 0.72);
        out[o + 2] = clamp(out[o + 2]! * 0.74);
      }
    }
  }
  mkdirSync(outDir, { recursive: true });
  const tmpPng = path.join(outDir, `${name}.png`);
  const outWebp = path.join(outDir, `${name}.webp`);
  writeFileSync(tmpPng, encodePng(W, H, out));
  execFileSync("cwebp", ["-quiet", "-q", "88", tmpPng, "-o", outWebp]);
  rmSync(tmpPng);
}
