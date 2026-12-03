import { describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import type { Provider } from "@/types";
import type { AppMode } from "@/types/proxy";
import {
  buildSwitchSections,
  queueMoveSortUpdates,
  type ProviderSection,
  type SwitchModeInput,
} from "@/components/providers/presentation";

const t = ((key: string, options?: Record<string, unknown>) =>
  options && "count" in options
    ? `${key}:${String(options.count)}`
    : key) as unknown as TFunction;

const provider = (id: string, overrides: Partial<Provider> = {}): Provider => ({
  id,
  name: id,
  settingsConfig: {},
  ...overrides,
});

const official = provider("official", { category: "official" });
const relay = provider("relay");
const backup = provider("backup");
/** Claude 下走 OpenAI 格式：需要路由 */
const converted = provider("converted", { meta: { apiFormat: "openai_chat" } });

function actions() {
  return {
    switchDirect: vi.fn(),
    needsRouteDialog: vi.fn(),
    exitAndUse: vi.fn(),
    routeTo: vi.fn(),
    queueAdd: vi.fn(),
    queueRemove: vi.fn(),
    queueMove: vi.fn(),
    stackAdd: vi.fn(),
    stackRemove: vi.fn(),
    stackSetDefault: vi.fn(),
  };
}

function build(
  overrides: Partial<SwitchModeInput> & { active: AppMode; view: AppMode },
) {
  const input: SwitchModeInput = {
    app: "claude",
    t,
    providers: [official, relay, backup, converted],
    directId: "relay",
    routeId: null,
    failoverOn: false,
    queue: [],
    stackMembers: new Map(),
    routingReason: () => "reason",
    serviceRunning: true,
    actions: actions(),
    ...overrides,
  };
  return { sections: buildSwitchSections(input), input };
}

const item = (sections: ProviderSection[], id: string) => {
  for (const section of sections) {
    const found = section.items.find((entry) => entry.provider.id === id);
    if (found) return { section: section.key, ...found.presentation };
  }
  throw new Error(`no card for ${id}`);
};

const button = (sections: ProviderSection[], id: string, key: string) => {
  const found = item(sections, id).buttons.find((b) => b.key === key);
  if (!found) throw new Error(`no ${key} button on ${id}`);
  return found;
};

/** 「更多」菜单里的「设为默认」 */
const setDefaultItem = (sections: ProviderSection[], id: string) => {
  const found = item(sections, id).menuItems?.find(
    (m) => m.key === "setDefault",
  );
  if (!found) throw new Error(`no setDefault menu item on ${id}`);
  return found;
};

describe("buildSwitchSections — direct", () => {
  it("marks the direct provider in use and asks before switching to one that needs routing", () => {
    const { sections, input } = build({ active: "direct", view: "direct" });

    expect(item(sections, "relay")).toMatchObject({
      tone: "direct",
      status: { label: "providerCard.status.inUse", dot: "direct" },
      buttons: [],
    });
    button(sections, "backup", "switch").onClick();
    expect(input.actions.switchDirect).toHaveBeenCalledWith(backup);

    button(sections, "converted", "switch").onClick();
    expect(input.actions.needsRouteDialog).toHaveBeenCalledWith(converted);
    expect(item(sections, "converted").chips.map((c) => c.key)).toContain(
      "needsRoute",
    );
  });

  it("offers back-to-direct while viewing direct from routing, except for providers that need routing", () => {
    const { sections, input } = build({
      active: "route",
      view: "direct",
      routeId: "backup",
    });

    expect(item(sections, "relay").chips.map((c) => c.key)).toContain("direct");
    button(sections, "backup", "exitAndUse").onClick();
    expect(input.actions.exitAndUse).toHaveBeenCalledWith(backup);
    expect(
      button(sections, "converted", "exitAndUse").disabledReason,
    ).toBeTruthy();
  });
});

describe("buildSwitchSections — delete guard", () => {
  it("disables delete on the direct provider in every view", () => {
    for (const view of ["direct", "route", "stack"] as AppMode[]) {
      const { sections } = build({ active: "direct", view });
      expect(item(sections, "relay").deleteDisabledReason).toBe(
        "providerCard.reason.inUseCannotDelete",
      );
      expect(item(sections, "backup").deleteDisabledReason).toBeUndefined();
    }
  });

  it("also disables delete on the provider being routed to while routing", () => {
    const { sections } = build({
      active: "route",
      view: "direct",
      routeId: "backup",
    });
    expect(item(sections, "relay").deleteDisabledReason).toBe(
      "providerCard.reason.directDefaultCannotDelete",
    );
    expect(item(sections, "backup").deleteDisabledReason).toBe(
      "providerCard.reason.inUseCannotDelete",
    );
    expect(item(sections, "converted").deleteDisabledReason).toBeUndefined();

    const direct = build({
      active: "direct",
      view: "route",
      routeId: "backup",
    });
    expect(
      item(direct.sections, "backup").deleteDisabledReason,
    ).toBeUndefined();
  });
});

describe("buildSwitchSections — route", () => {
  it("routes to a provider and keeps official subscriptions out", () => {
    const { sections, input } = build({
      active: "route",
      view: "route",
      routeId: "backup",
    });

    expect(item(sections, "backup")).toMatchObject({
      tone: "route",
      status: { label: "providerCard.status.routing" },
    });
    button(sections, "relay", "routeHere").onClick();
    expect(input.actions.routeTo).toHaveBeenCalledWith(relay);
    expect(item(sections, "relay").chips).toEqual([]);
    expect(item(sections, "official").dim).toBe(true);
    expect(button(sections, "official", "blocked").disabledReason).toBe(
      "providerCard.reason.noRoute",
    );
  });

  it("splits the failover queue from the rest and only moves within the queue", () => {
    const { sections, input } = build({
      active: "route",
      view: "route",
      routeId: "relay",
      failoverOn: true,
      queue: ["relay", "backup"],
    });

    expect(sections.map((s) => [s.key, s.items.length])).toEqual([
      ["queue", 2],
      ["rest", 2],
    ]);
    expect(item(sections, "relay")).toMatchObject({
      tone: "route",
      showHealth: true,
      chips: [{ key: "priority", label: "P1" }],
    });
    expect(item(sections, "relay").move?.onUp).toBeUndefined();
    item(sections, "relay").move?.onDown?.();
    expect(input.actions.queueMove).toHaveBeenCalledWith(relay, 1);
    expect(item(sections, "backup").move?.onDown).toBeUndefined();

    button(sections, "converted", "queueAdd").onClick();
    expect(input.actions.queueAdd).toHaveBeenCalledWith(converted);
    button(sections, "backup", "queueRemove").onClick();
    expect(input.actions.queueRemove).toHaveBeenCalledWith(backup);

    const outside = build({
      active: "route",
      view: "route",
      routeId: "backup",
      failoverOn: true,
      queue: ["backup"],
    });
    expect(item(outside.sections, "relay")).toMatchObject({
      section: "rest",
      chips: [],
    });
  });

  it("numbers the queue by its full order and marks the recorded route, not the first visible card", () => {
    const { sections, input } = build({
      active: "route",
      view: "route",
      routeId: "backup",
      failoverOn: true,
      queue: ["relay", "backup", "converted"],
      providers: [backup, converted],
    });

    expect(item(sections, "backup").chips).toEqual([
      { key: "priority", label: "P2", tone: "outline" },
    ]);
    expect(item(sections, "converted").chips[0].label).toBe("P3");
    item(sections, "backup").move?.onUp?.();
    expect(input.actions.queueMove).toHaveBeenCalledWith(backup, -1);
    expect(item(sections, "converted").move?.onDown).toBeUndefined();

    expect(item(sections, "backup")).toMatchObject({
      tone: "route",
      status: { label: "providerCard.status.routing" },
    });
    expect(item(sections, "converted").status).toBeUndefined();

    const fallback = build({
      active: "route",
      view: "route",
      routeId: "official",
      failoverOn: true,
      queue: ["relay", "backup"],
    });
    expect(item(fallback.sections, "relay").tone).toBe("route");
    expect(item(fallback.sections, "backup").tone).toBeUndefined();
  });

  it("keeps Codex official accounts out of the failover queue with a reason", () => {
    const codexOfficial = provider("codex-official", {
      category: "official",
      settingsConfig: { auth: {}, config: "" },
    });
    const { sections, input } = build({
      app: "codex",
      active: "route",
      view: "route",
      routeId: "relay",
      failoverOn: true,
      queue: ["relay"],
      providers: [relay, backup, codexOfficial],
    });

    expect(item(sections, "codex-official").dim).toBe(true);
    expect(button(sections, "codex-official", "blocked").disabledReason).toBe(
      "providerCard.reason.noFailover",
    );
    button(sections, "backup", "queueAdd").onClick();
    expect(input.actions.queueAdd).toHaveBeenCalledWith(backup);
  });

  it("offers no row action while previewing route from direct", () => {
    const { sections } = build({
      active: "direct",
      view: "route",
      routeId: "backup",
    });

    for (const id of ["relay", "backup", "converted"]) {
      expect(item(sections, id).buttons).toEqual([]);
      expect(item(sections, id).chips).toEqual([]);
      expect(item(sections, id).menuItems).toBeUndefined();
    }
    expect(item(sections, "official")).toMatchObject({
      dim: true,
      buttons: [],
      chips: [{ key: "official", title: "providerCard.reason.noRoute" }],
    });
  });
});

describe("buildSwitchSections — stack", () => {
  it("shows the default, members and available providers", () => {
    const { sections, input } = build({
      active: "stack",
      view: "stack",
      routeId: "relay",
      stackMembers: new Map([
        ["relay", 2],
        ["backup", 0],
      ]),
    });

    expect(sections.map((s) => [s.key, s.items.length])).toEqual([
      ["default", 1],
      ["members", 1],
      ["available", 2],
    ]);
    expect(item(sections, "relay")).toMatchObject({
      section: "default",
      tone: "stack",
      status: { label: "providerCard.status.currentDefault" },
    });
    expect(item(sections, "backup").chips[0]).toMatchObject({
      key: "models",
      tone: "warning",
    });
    expect(item(sections, "backup").buttons.map((b) => b.key)).toEqual([
      "remove",
    ]);
    button(sections, "backup", "remove").onClick();
    expect(input.actions.stackRemove).toHaveBeenCalledWith(backup);
    expect(setDefaultItem(sections, "backup")).toMatchObject({
      label: "providerCard.action.setDefault",
      disabledReason: undefined,
    });
    setDefaultItem(sections, "backup").onSelect();
    expect(input.actions.stackSetDefault).toHaveBeenCalledWith(backup);

    button(sections, "converted", "add").onClick();
    expect(input.actions.stackAdd).toHaveBeenCalledWith(converted);
    setDefaultItem(sections, "converted").onSelect();
    expect(input.actions.stackSetDefault).toHaveBeenCalledWith(converted);
    expect(item(sections, "relay").menuItems).toBeUndefined();
    expect(button(sections, "official", "blocked").disabledReason).toBe(
      "providerCard.reason.noStack",
    );
    expect(item(sections, "official").menuItems).toBeUndefined();
  });

  it("previews the stack outside Stack mode: rows only edit the list", () => {
    const { sections, input } = build({
      active: "direct",
      view: "stack",
      routeId: null,
      stackMembers: new Map([["backup", 1]]),
    });

    expect(item(sections, "relay")).toMatchObject({
      section: "default",
      tone: undefined,
      status: { label: "providerCard.status.defaultAfterSwitch" },
    });
    expect(item(sections, "backup").buttons.map((b) => b.key)).toEqual([
      "remove",
    ]);
    expect(item(sections, "converted").buttons.map((b) => b.key)).toEqual([
      "add",
    ]);
    button(sections, "converted", "add").onClick();
    expect(input.actions.stackAdd).toHaveBeenCalledWith(converted);
    button(sections, "backup", "remove").onClick();
    expect(input.actions.stackRemove).toHaveBeenCalledWith(backup);
    expect(input.actions.stackSetDefault).not.toHaveBeenCalled();
    expect(setDefaultItem(sections, "backup").disabledReason).toBeUndefined();
    setDefaultItem(sections, "converted").onSelect();
    expect(input.actions.stackSetDefault).toHaveBeenCalledWith(converted);
  });

  it("does not let the Stack default change from the preview while routing", () => {
    const { sections } = build({
      active: "route",
      view: "stack",
      routeId: "relay",
      stackMembers: new Map([["backup", 1]]),
    });

    expect(item(sections, "relay").section).toBe("default");
    for (const id of ["backup", "converted"]) {
      expect(setDefaultItem(sections, id).disabledReason).toBe(
        "providerCard.reason.defaultWhileRouting",
      );
    }
  });

  it("shows a Codex official account outside Stack mode with only the reason it cannot be added", () => {
    const account = provider("account", {
      category: "official",
      settingsConfig: { auth: {}, config: "" },
    });
    const { sections, input } = build({
      app: "codex",
      active: "direct",
      view: "stack",
      providers: [relay, account],
    });

    expect(item(sections, "account").section).toBe("available");
    expect(item(sections, "account").buttons.map((b) => b.key)).toEqual([
      "add",
    ]);
    expect(button(sections, "account", "add").disabledReason).toBe(
      "providerCard.reason.officialStack",
    );
    expect(setDefaultItem(sections, "account").disabledReason).toBeUndefined();
    setDefaultItem(sections, "account").onSelect();
    expect(input.actions.stackSetDefault).toHaveBeenCalledWith(account);
  });
});

describe("queueMoveSortUpdates", () => {
  it("swaps the two positions of a sorted queue", () => {
    expect(
      queueMoveSortUpdates(
        [
          { providerId: "a", sortIndex: 1 },
          { providerId: "b", sortIndex: 4 },
        ],
        {},
        "b",
        -1,
      ),
    ).toEqual([
      { id: "b", sortIndex: 1 },
      { id: "a", sortIndex: 4 },
    ]);
  });

  it("keeps positions distinct when sort indexes tie", () => {
    expect(
      queueMoveSortUpdates(
        [
          { providerId: "a", sortIndex: 2 },
          { providerId: "b", sortIndex: 2 },
        ],
        {},
        "b",
        -1,
      ),
    ).toEqual([
      { id: "b", sortIndex: 2 },
      { id: "a", sortIndex: 3 },
    ]);
  });

  it("keeps positions distinct when an unsorted provider falls back onto a used index", () => {
    expect(
      queueMoveSortUpdates(
        [{ providerId: "a", sortIndex: 1 }, { providerId: "b" }],
        {},
        "b",
        -1,
      ),
    ).toEqual([
      { id: "b", sortIndex: 1 },
      { id: "a", sortIndex: 2 },
    ]);
  });

  it("returns null when the move would leave the queue", () => {
    const items = [
      { providerId: "a", sortIndex: 0 },
      { providerId: "b", sortIndex: 1 },
    ];
    expect(queueMoveSortUpdates(items, {}, "a", -1)).toBeNull();
    expect(queueMoveSortUpdates(items, {}, "b", 1)).toBeNull();
    expect(queueMoveSortUpdates(items, {}, "x", 1)).toBeNull();
  });
});
