export interface GateAsset {
  creditPrice: number;
}

export type GateDecision =
  | { allow: true }
  | { allow: false; code: "CREDIT_INSUFFICIENT" };

/**
 * 统一下载闸门（B4-04 §2.2 第 4 步）。
 * P0 恒放行；P2 起 credit_price > 0 时在此执行幂等积分扣减事务，
 * 页面与客户端零改动。绝不信任前端传入的扣减结果。
 */
export function canDownload(_asset: GateAsset, _subjectId: string): GateDecision {
  return { allow: true };
}
