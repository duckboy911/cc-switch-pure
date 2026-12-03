import { invoke } from "@tauri-apps/api/core";

import type {
  CreateProviderInput,
  TargetAgent,
  TargetAgentSnapshot,
  UpdateProviderInput,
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

export async function updateProvider(
  input: UpdateProviderInput,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("update_provider", {
    input,
  });
}

export async function duplicateProvider(
  targetAgent: TargetAgent,
  providerId: string,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("duplicate_provider", {
    targetAgent,
    providerId,
  });
}

export async function deleteProvider(
  targetAgent: TargetAgent,
  providerId: string,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("delete_provider", {
    targetAgent,
    providerId,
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

export async function reapplyActiveProvider(
  targetAgent: TargetAgent,
): Promise<TargetAgentSnapshot> {
  return invoke<TargetAgentSnapshot>("reapply_active_provider", {
    targetAgent,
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
