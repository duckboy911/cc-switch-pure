import { invoke } from "@tauri-apps/api/core";
import type { AppIdWith } from "@/config/appSpecs";

export interface PiCurrentState {
  enabledProviderIds: string[];
  defaultProviderId: string | null;
}

export const piApi = {
  async getCurrentState(
    app: AppIdWith<"piFamily"> = "pi",
  ): Promise<PiCurrentState> {
    return await invoke(`get_${app}_current_state`);
  },
};
