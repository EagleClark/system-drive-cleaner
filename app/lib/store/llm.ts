import { create } from 'zustand';
import type { LlmConfig, LlmProtocol } from '../types';

const STORAGE_KEY = 'drivetidy-llm';
const PROTOCOLS: LlmProtocol[] = [
  'openai',
  'openai-responses',
  'anthropic',
  'gemini',
  'ollama',
];

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  protocol: 'openai',
  endpoint: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  proxy: '',
};

interface LlmStore {
  config: LlmConfig;
  modelOptions: string[];
  enabled: boolean;
  initialized: boolean;
  initLlm: () => void;
  updateConfig: (patch: Partial<LlmConfig>) => void;
  setModelOptions: (models: string[]) => void;
  setEnabled: (enabled: boolean) => void;
}

function normalizeModels(models: string[]): string[] {
  return Array.from(
    new Set(
      models
        .map((model) => model.trim())
        .filter((model) => model.length > 0),
    ),
  );
}

function readStoredState(): {
  config: LlmConfig;
  modelOptions: string[];
  enabled: boolean;
} {
  if (typeof window === 'undefined') {
    return { config: DEFAULT_LLM_CONFIG, modelOptions: [], enabled: true };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { config: DEFAULT_LLM_CONFIG, modelOptions: [], enabled: true };
    }

    const parsed = JSON.parse(raw) as {
      config?: Partial<LlmConfig>;
      modelOptions?: string[];
      enabled?: boolean;
    };

    const source = parsed.config ?? {};
    const config: LlmConfig = {
      protocol: PROTOCOLS.includes(source.protocol as LlmProtocol)
        ? (source.protocol as LlmProtocol)
        : DEFAULT_LLM_CONFIG.protocol,
      endpoint:
        typeof source.endpoint === 'string'
          ? source.endpoint
          : DEFAULT_LLM_CONFIG.endpoint,
      model:
        typeof source.model === 'string'
          ? source.model
          : DEFAULT_LLM_CONFIG.model,
      apiKey:
        typeof source.apiKey === 'string'
          ? source.apiKey
          : DEFAULT_LLM_CONFIG.apiKey,
      proxy:
        typeof source.proxy === 'string'
          ? source.proxy
          : DEFAULT_LLM_CONFIG.proxy,
    };
    if (!PROTOCOLS.includes(config.protocol)) {
      config.protocol = 'openai';
    }

    return {
      config,
      modelOptions: Array.isArray(parsed.modelOptions)
        ? normalizeModels(parsed.modelOptions)
        : [],
      enabled: parsed.enabled !== false,
    };
  } catch {
    return { config: DEFAULT_LLM_CONFIG, modelOptions: [], enabled: true };
  }
}

function persist(config: LlmConfig, modelOptions: string[], enabled: boolean) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ config, modelOptions, enabled }),
    );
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
      url.hostname === '[::1]' ||
      url.hostname === '::1' ||
      url.hostname === '0.0.0.0' ||
      url.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}

export function isLlmReady(config: LlmConfig): boolean {
  if (!isLlmConfigured(config)) {
    return false;
  }

  if (config.protocol === 'ollama') {
    return true;
  }

  return Boolean(config.apiKey.trim()) || isLocalEndpoint(config.endpoint);
}

export function isLlmActive(config: LlmConfig, enabled: boolean): boolean {
  return enabled && isLlmReady(config);
}

export const useLlm = create<LlmStore>()((set, get) => ({
  config: DEFAULT_LLM_CONFIG,
  modelOptions: [],
  enabled: true,
  initialized: false,
  initLlm: () => {
    const stored = readStoredState();
    set({ ...stored, initialized: true });
  },
  updateConfig: (patch) => {
    const next = { ...get().config, ...patch };
    set({ config: next });
    persist(next, get().modelOptions, get().enabled);
  },
  setModelOptions: (models) => {
    const next = normalizeModels(models);
    set({ modelOptions: next });
    persist(get().config, next, get().enabled);
  },
  setEnabled: (enabled) => {
    set({ enabled });
    persist(get().config, get().modelOptions, enabled);
  },
}));

export function resetLlmStore() {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
  }
  useLlm.setState({
    config: DEFAULT_LLM_CONFIG,
    modelOptions: [],
    enabled: true,
    initialized: false,
  });
}
