/**
 * 预设的厂商 / 版本分组：仅保留非商业的云服务商多版本分组（如 AWS Bedrock AKSK / API Key）。
 */
export interface PresetFamilyInfo {
  name: string;
  nameKey?: string;
  planOrder?: readonly PresetPlanKey[];
}

export const PRESET_FAMILIES = {
  "aws-bedrock": { name: "AWS Bedrock" },
} as const satisfies Record<string, PresetFamilyInfo>;

export type PresetFamilyId = keyof typeof PRESET_FAMILIES;

export const PRESET_PLAN_KEYS = ["aksk", "apiKey"] as const;

export type PresetPlanKey = (typeof PRESET_PLAN_KEYS)[number];

export const PRESET_REGION_KEYS = ["cn", "intl"] as const;

export type PresetRegionKey = (typeof PRESET_REGION_KEYS)[number];

export interface PresetFamilyFields {
  family?: PresetFamilyId;
  planKey?: PresetPlanKey;
  regionKey?: PresetRegionKey;
}
