import { invoke } from "@tauri-apps/api/core";

import type {
  CreateProviderInput,
  TargetAgent,
  TargetAgentSnapshot,
} from "@/types/provider";

export async function getTargetAgentSnapshot(
  targetAgent: TargetAgent,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("get_target_agent_snapshot", {
    targetAgent,
  });
}

export async function addProvider(
  input: CreateProviderInput,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("add_provider", {
    input,
  });
}

export async function switchProvider(
  targetAgent: TargetAgent,
  providerId: string,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("switch_provider", {
    targetAgent,
    providerId,
  });
}

export function formatInvokeError(err: unknown): string {
  if (typeof err === "string") {
    return err;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}
