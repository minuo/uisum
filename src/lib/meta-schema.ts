import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";

export interface DimensionSpec {
  symbol: string;
  label: string;
  value: number | string;
  unit: string;
}

export interface AssetSpecs {
  standard_code: string;
  part_type?: string;
  series?: string;
  nominal_size?: string;
  pressure_rating?: string;
  material?: string;
  dimensions?: DimensionSpec[];
  notes?: string;
}

export interface MetaJson {
  schema_version: 1;
  title: string;
  summary?: string;
  specs?: AssetSpecs;
  render?: {
    route?: "auto" | "fast" | "studio";
    theme?: "steel" | "slate" | "warm" | "white";
    whiteBackground?: boolean;
    fill?: number;
    size?: number;
    ssaa?: number;
    studio_samples?: number;
    note?: string;
  };
  kind: "3d" | "2d";
  source: { statement: string; origin: "self" | "collected"; url?: string; author?: string };
  license: { statement: string; spdx?: string; attribution_required?: boolean };
  formats: Array<{
    format: string;
    file: string;
    software: string;
    software_version: string;
    sha256?: string;
    byte_size?: number;
  }>;
  units: string;
  geometry: Record<string, unknown> | null;
  classification: { categories: string[]; tags: string[] };
  previews?: {
    turntable?: Array<{ file: string; width: number; height: number; bytes: number }>;
    glb?: { file: string; poly_count: number; texture_count: number };
    pdf?: string;
    // 2D 图纸预览页（1..40 页，每页宽 ≤800、≤150KB；由多页 drawing.pdf 或人工截图派生）
    pages?: Array<{ file: string; width: number; height: number; bytes: number }>;
    svg?: string;
  };
}

const schemaPath = path.join(process.cwd(), "config", "meta.schema.json");
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate: ValidateFunction = ajv.compile(JSON.parse(readFileSync(schemaPath, "utf8")));

export function validateMetaJson(value: unknown): { ok: true; meta: MetaJson } | { ok: false; errors: string[] } {
  if (!validate(value)) {
    return {
      ok: false,
      errors: (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`),
    };
  }
  const meta = value as MetaJson;
  // B4-06：验证期彻底不接收 GLB / SVG 预览产物。
  if (meta.previews?.glb || meta.previews?.svg) {
    return { ok: false, errors: ["验证期不接收 GLB / SVG 预览产物（V1.1 启用）"] };
  }
  if (meta.specs?.dimensions) {
    const seen = new Set<string>();
    for (const dim of meta.specs.dimensions) {
      if (seen.has(dim.symbol)) {
        return { ok: false, errors: [`/specs/dimensions 符号重复：${dim.symbol}`] };
      }
      seen.add(dim.symbol);
    }
  }
  return { ok: true, meta };
}
