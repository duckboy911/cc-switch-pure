import { describe, expect, it } from "vitest";
import { piProviderPresets } from "@/config/piProviderPresets";
import {
  dshAccountPreset,
  dshProviderPresets,
} from "@/config/dshProviderPresets";
import { zcodeProviderPresets } from "@/config/zcodeProviderPresets";
import { hasIcon } from "@/icons/extracted";

const FORBIDDEN_LINK_PATTERN =
  /(aff=|invitecode=|utm_medium=sponsor|ref=cc|track_id=|channel=ccswitch)/i;

describe("Additive App Provider Presets (Pi, DeepSeek Harness, ZCode)", () => {
  const allPresets = [
    ...piProviderPresets,
    ...dshProviderPresets,
    dshAccountPreset,
    ...zcodeProviderPresets,
  ];

  it("provides clean non-empty presets for pi, dsh, and zcode", () => {
    expect(piProviderPresets.length).toBeGreaterThan(0);
    expect(dshProviderPresets.length).toBeGreaterThan(0);
    expect(zcodeProviderPresets.length).toBeGreaterThan(0);
  });

  it("uses valid built-in icons on every preset that specifies one", () => {
    for (const preset of allPresets) {
      if (preset.icon) {
        expect(hasIcon(preset.icon), `${preset.name}:${preset.icon}`).toBe(
          true,
        );
      }
    }
  });

  it("contains zero affiliate or sponsor referral links and zero partner fields", () => {
    for (const preset of allPresets) {
      expect(preset.websiteUrl).not.toMatch(FORBIDDEN_LINK_PATTERN);
      if (preset.apiKeyUrl) {
        expect(preset.apiKeyUrl).not.toMatch(FORBIDDEN_LINK_PATTERN);
      }
      const raw = preset as unknown as Record<string, unknown>;
      expect(raw.isPartner).toBeUndefined();
      expect(raw.primePartner).toBeUndefined();
      expect(raw.partnerPromotionKey).toBeUndefined();
    }
  });
});
