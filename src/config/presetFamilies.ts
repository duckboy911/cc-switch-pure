/**
 * 预设的厂商 / 版本分组：仅保留非商业的官方模型厂商与云服务商多版本分组。
 */
export interface PresetFamilyInfo {
  name: string;
  nameKey?: string;
  planOrder?: readonly PresetPlanKey[];
}

export const PRESET_FAMILIES = {
  astron: { name: "Astron" },
  "aws-bedrock": { name: "AWS Bedrock" },
  "baidu-qianfan": { name: "Baidu Qianfan" },
  kimi: {
    name: "Kimi",
    planOrder: ["payg", "coding"],
  },
  minimax: { name: "MiniMax" },
  qianwen: { name: "千问AI平台" },
  qwencloud: { name: "QwenCloud" },
  stepfun: { name: "StepFun" },
  streamlake: { name: "StreamLake" },
  tencent: {
    name: "Tencent Cloud",
    nameKey: "providerPreset.family.tencent",
    planOrder: ["tokenPlan", "enterpriseLite", "enterprisePro"],
  },
  volcengine: {
    name: "Volcengine",
    nameKey: "providerPreset.family.volcengine",
  },
  "xiaomi-mimo": { name: "Xiaomi MiMo" },
  zhipu: { name: "Zhipu GLM" },
} as const satisfies Record<string, PresetFamilyInfo>;

export type PresetFamilyId = keyof typeof PRESET_FAMILIES;

export const PRESET_PLAN_KEYS = [
  "payg",
  "coding",
  "codingPlan",
  "agentPlan",
  "tokenPlan",
  "enterpriseLite",
  "enterprisePro",
  "stepPlan",
  "aksk",
  "apiKey",
] as const;

export type PresetPlanKey = (typeof PRESET_PLAN_KEYS)[number];

export const PRESET_REGION_KEYS = ["cn", "intl"] as const;

export type PresetRegionKey = (typeof PRESET_REGION_KEYS)[number];

export interface PresetFamilyFields {
  family?: PresetFamilyId;
  planKey?: PresetPlanKey;
  regionKey?: PresetRegionKey;
}
