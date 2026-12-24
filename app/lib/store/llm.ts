import { create } from 'zustand';
import type { LlmConfig } from '../types';

const STORAGE_KEY = 'drivetidy-llm';

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  endpoint: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  proxy: '',
};

interface LlmStore {
  config: LlmConfig;
  enabled: boolean;
  initialized: boolean;
  initLlm: () => void;
  updateConfig: (patch: Partial<LlmConfig>) => void;
  setEnabled: (enabled: boolean) => void;
}

function readStoredState(): { config: LlmConfig; enabled: boolean } {
  if (typeof window === 'undefined') {
    return { config: DEFAULT_LLM_CONFIG, enabled: true };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { config: DEFAULT_LLM_CONFIG, enabled: true };
    }

    const parsed = JSON.parse(raw) as {
      config?: Partial<LlmConfig>;
      enabled?: boolean;
    };

    return {
      config: { ...DEFAULT_LLM_CONFIG, ...(parsed.config ?? {}) },
      enabled: parsed.enabled !== false,
    };
  } catch {
    return { config: DEFAULT_LLM_CONFIG, enabled: true };
  }
}

function persist(config: LlmConfig, enabled: boolean) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ config, enabled }));
  } catch {
    // 本地存储不可用时仍允许当次使用。
  }
}

export function isLlmConfigured(config: LlmConfig): boolean {
  return Boolean(config.endpoint.trim() && config.model.trim());
}

function isLocalEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint.trim());
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '0.0.0.0' ||
      url.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}

export function isLlmReady(config: LlmConfig): boolean {
  return (
    isLlmConfigured(config) &&
    (Boolean(config.apiKey.trim()) || isLocalEndpoint(config.endpoint))
  );
}

export function isLlmActive(config: LlmConfig, enabled: boolean): boolean {
  return enabled && isLlmReady(config);
}

export const useLlm = create<LlmStore>()((set, get) => ({
  config: DEFAULT_LLM_CONFIG,
  enabled: true,
  initialized: false,
  initLlm: () => {
    const stored = readStoredState();
    set({ ...stored, initialized: true });
  },
  updateConfig: (patch) => {
    const next = { ...get().config, ...patch };
    set({ config: next });
    persist(next, get().enabled);
  },
  setEnabled: (enabled) => {
    set({ enabled });
    persist(get().config, enabled);
  },
}));

export function resetLlmStore() {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
  }
  useLlm.setState({
    config: DEFAULT_LLM_CONFIG,
    enabled: true,
    initialized: false,
  });
}
