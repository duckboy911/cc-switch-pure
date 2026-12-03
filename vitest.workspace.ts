import path from "node:path";
import { configDefaults, defineWorkspace } from "vitest/config";

const SRC_ALIAS = {
  "@": path.resolve(__dirname, "./src"),
};

/**
 * Pure-Node tests with no DOM/RTL dependency and no module/global/env
 * mutations. Safe to run in `node` without `setupFiles` and without per-file
 * worker isolation (`isolate: false`).
 */
const NODE_UNISOLATED_INCLUDE = [
  // src/utils
  "src/utils/codexConfigUtils.test.ts",
  "src/utils/providerCapabilities.test.ts",
  "src/utils/providerIcon.test.ts",
  // tests/components (pure helper/logic tests)
  "tests/components/ProviderCardLayout.test.ts",
  "tests/components/ProviderForm.codexCatalog.test.ts",
  "tests/components/SelectContentScroll.test.ts",
  "tests/components/SelectItemIndicator.test.ts",
  "tests/components/codexReasoningLevelsLabel.test.ts",
  "tests/components/providerPresentation.test.ts",
  // tests/config
  "tests/config/appConfig.test.tsx",
  "tests/config/appSpecs.test.ts",
  "tests/config/claudeProviderPresets.test.ts",
  "tests/config/codexTemplates.test.ts",
  "tests/config/languages.test.ts",
  "tests/config/localeParity.test.ts",
  // tests/icons
  "tests/icons/themeAdapt.test.ts",
  // tests/lib
  "tests/lib/cn.test.ts",
  "tests/lib/requestOverrides.test.ts",
  "tests/lib/userAgent.test.ts",
  // tests/utils
  "tests/utils/claudeEditorOverlay.test.ts",
  "tests/utils/codexConfigUtils.baseUrl.test.ts",
  "tests/utils/codexConfigUtils.codex.test.ts",
  "tests/utils/errorUtils.test.ts",
  "tests/utils/providerConfigUtils.bedrock.test.ts",
  "tests/utils/providerMetaUtils.test.ts",
  "tests/utils/routeSwitchNotification.test.ts",
  "tests/utils/textNormalization.test.ts",
];

/**
 * Non-DOM tests that use `vi.mock`, `vi.stubGlobal`, fake timers, or
 * `process.env` mutations. Run in `node` without jsdom/MSW setup,
 * keeping per-file isolation (`isolate: true`).
 */
const NODE_ISOLATED_INCLUDE = [
  "src/lib/api/model-fetch.test.ts",
  "tests/lib/toast.test.ts",
  "tests/utils/deepClone.test.ts",
];

export default defineWorkspace([
  {
    resolve: {
      alias: SRC_ALIAS,
    },
    test: {
      name: "node-unisolated",
      include: NODE_UNISOLATED_INCLUDE,
      environment: "node",
      setupFiles: [],
      globals: true,
      isolate: false,
    },
  },
  {
    resolve: {
      alias: SRC_ALIAS,
    },
    test: {
      name: "node-isolated",
      include: NODE_ISOLATED_INCLUDE,
      environment: "node",
      setupFiles: [],
      globals: true,
      isolate: true,
    },
  },
  {
    extends: "./vitest.config.ts",
    test: {
      name: "jsdom",
      exclude: [
        ...configDefaults.exclude,
        ...NODE_UNISOLATED_INCLUDE,
        ...NODE_ISOLATED_INCLUDE,
      ],
      pool: "forks",
      isolate: true,
    },
  },
]);
