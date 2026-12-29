// DDL 中 assets.kind 为 TEXT + CHECK ('3d','2d')，Prisma 映射为 String。
export type AssetKind = "3d" | "2d";

export function toAssetKind(kind: AssetKind): AssetKind {
  return kind;
}

export function fromAssetKind(kind: string): AssetKind {
  return kind === "2d" ? "2d" : "3d";
}
