import type { TargetAgent } from "@/types/provider";

export function targetAgentLabel(agent: TargetAgent): string {
  return agent === "claude_code" ? "Claude Code" : "Codex";
}
