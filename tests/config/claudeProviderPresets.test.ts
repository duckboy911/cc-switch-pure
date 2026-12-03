import { describe, expect, it } from "vitest";
import { providerPresets } from "@/config/claudeProviderPresets";
import { codexProviderPresets } from "@/config/codexProviderPresets";
import { hasIcon } from "@/icons/extracted";
import type { Provider } from "@/types";
import { providerNeedsRouting } from "@/utils/providerCapabilities";

describe("Claude Code Provider Presets", () => {
  it("includes Claude Official and clean generic compatible presets", () => {
    const names = providerPresets.map((p) => p.name);
    expect(names).toContain("Claude Official");
    expect(names).toContain("Anthropic Compatible");
    expect(names).toContain("OpenAI Chat Compatible");
    expect(names).toContain("OpenAI Responses Compatible");
    expect(names).toContain("Gemini Native Compatible");
  });

  it("marks OpenAI Chat Compatible as requiring local routing", () => {
    const preset = providerPresets.find(
      (p) => p.name === "OpenAI Chat Compatible",
    );
    expect(preset).toBeDefined();
    const provider: Provider = {
      id: "openai-chat",
      name: preset!.name,
      category: preset!.category,
      settingsConfig: preset!.settingsConfig as Record<string, any>,
      meta: { apiFormat: preset!.apiFormat },
    };
    expect(providerNeedsRouting("claude", provider)).toBe(true);
  });

  it("uses valid built-in icons on every preset that specifies one", () => {
    for (const preset of [...providerPresets, ...codexProviderPresets]) {
      if (preset.icon) {
        expect(hasIcon(preset.icon), `${preset.name}:${preset.icon}`).toBe(
          true,
        );
      }
    }
  });

  it("contains zero affiliate or sponsor referral links", () => {
    const forbidden = /(aff=|invitecode=|utm_medium=sponsor|ref=cc)/i;
    for (const preset of [...providerPresets, ...codexProviderPresets]) {
      expect(preset.websiteUrl).not.toMatch(forbidden);
      if (preset.apiKeyUrl) {
        expect(preset.apiKeyUrl).not.toMatch(forbidden);
      }
    }
  });
});

describe("AWS Bedrock Provider Presets", () => {
  const bedrockAksk = providerPresets.find(
    (p) => p.name === "AWS Bedrock (AKSK)",
  );

  it("should include AWS Bedrock (AKSK) preset", () => {
    expect(bedrockAksk).toBeDefined();
  });

  it("AKSK preset should have required AWS env variables", () => {
    const env = (bedrockAksk!.settingsConfig as any).env;
    expect(env).toHaveProperty("AWS_ACCESS_KEY_ID");
    expect(env).toHaveProperty("AWS_SECRET_ACCESS_KEY");
    expect(env).toHaveProperty("AWS_REGION");
    expect(env).toHaveProperty("CLAUDE_CODE_USE_BEDROCK", "1");
  });

  it("AKSK preset should have template values for AWS credentials", () => {
    expect(bedrockAksk!.templateValues).toBeDefined();
    expect(bedrockAksk!.templateValues!.AWS_ACCESS_KEY_ID).toBeDefined();
    expect(bedrockAksk!.templateValues!.AWS_SECRET_ACCESS_KEY).toBeDefined();
    expect(bedrockAksk!.templateValues!.AWS_REGION).toBeDefined();
    expect(bedrockAksk!.templateValues!.AWS_REGION.editorValue).toBe(
      "us-west-2",
    );
  });

  it("AKSK preset should have correct base URL template", () => {
    const env = (bedrockAksk!.settingsConfig as any).env;
    expect(env.ANTHROPIC_BASE_URL).toContain("bedrock-runtime");
    expect(env.ANTHROPIC_BASE_URL).toContain("${AWS_REGION}");
  });

  it("AKSK preset should have cloud_provider category", () => {
    expect(bedrockAksk!.category).toBe("cloud_provider");
  });

  it("AKSK preset should have Bedrock model as default", () => {
    const env = (bedrockAksk!.settingsConfig as any).env;
    expect(env.ANTHROPIC_MODEL).toContain("anthropic.claude");
  });

  const bedrockApiKey = providerPresets.find(
    (p) => p.name === "AWS Bedrock (API Key)",
  );

  it("should include AWS Bedrock (API Key) preset", () => {
    expect(bedrockApiKey).toBeDefined();
  });

  it("API Key preset should carry the key in AWS_BEARER_TOKEN_BEDROCK", () => {
    const config = bedrockApiKey!.settingsConfig as any;
    expect(config).not.toHaveProperty("apiKey");
    expect(config.env).toHaveProperty(
      "AWS_BEARER_TOKEN_BEDROCK",
      "${AWS_BEARER_TOKEN_BEDROCK}",
    );
    expect(config.env).toHaveProperty("AWS_REGION");
    expect(config.env).toHaveProperty("CLAUDE_CODE_USE_BEDROCK", "1");
  });

  it("API Key preset should NOT have AKSK env variables", () => {
    const env = (bedrockApiKey!.settingsConfig as any).env;
    expect(env).not.toHaveProperty("AWS_ACCESS_KEY_ID");
    expect(env).not.toHaveProperty("AWS_SECRET_ACCESS_KEY");
  });

  it("API Key preset should have cloud_provider category", () => {
    expect(bedrockApiKey!.category).toBe("cloud_provider");
  });
});
