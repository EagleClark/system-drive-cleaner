import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LLM_CONFIG,
  isLlmActive,
  isLlmConfigured,
  isLlmReady,
  resetLlmStore,
  useLlm,
} from '@/app/lib/store/llm';

describe('LLM 配置', () => {
  it('远程服务需要 API Key，本地模型可以留空', () => {
    expect(isLlmConfigured(DEFAULT_LLM_CONFIG)).toBe(true);
    expect(isLlmReady(DEFAULT_LLM_CONFIG)).toBe(false);
    expect(isLlmReady({ ...DEFAULT_LLM_CONFIG, apiKey: 'sk-test' })).toBe(true);
    expect(
      isLlmReady({
        ...DEFAULT_LLM_CONFIG,
        endpoint: 'http://localhost:11434/v1',
        apiKey: '',
      }),
    ).toBe(true);
    expect(
      isLlmConfigured({
        ...DEFAULT_LLM_CONFIG,
        endpoint: '',
      }),
    ).toBe(false);
    expect(isLlmActive(DEFAULT_LLM_CONFIG, true)).toBe(false);
    expect(
      isLlmActive({ ...DEFAULT_LLM_CONFIG, apiKey: 'sk-test' }, true),
    ).toBe(true);
    expect(
      isLlmActive({ ...DEFAULT_LLM_CONFIG, apiKey: 'sk-test' }, false),
    ).toBe(false);
    expect(
      isLlmReady({
        ...DEFAULT_LLM_CONFIG,
        protocol: 'ollama',
        endpoint: 'http://192.168.1.20:11434',
        apiKey: '',
      }),
    ).toBe(true);
  });

  it('更新配置与模型列表时写入本机存储', () => {
    resetLlmStore();
    useLlm.getState().initLlm();
    useLlm.getState().updateConfig({ apiKey: 'sk-persisted', model: 'demo-model' });
    useLlm.getState().setModelOptions(['demo-model', 'model-b', 'demo-model']);
    useLlm.getState().setEnabled(false);

    const stored = JSON.parse(window.localStorage.getItem('drivetidy-llm') ?? '{}');

    expect(stored.config.apiKey).toBe('sk-persisted');
    expect(stored.config.model).toBe('demo-model');
    expect(stored.modelOptions).toEqual(['demo-model', 'model-b']);
    expect(stored.enabled).toBe(false);

    useLlm.setState({
      config: DEFAULT_LLM_CONFIG,
      modelOptions: [],
      enabled: true,
      initialized: false,
    });
    useLlm.getState().initLlm();
    expect(useLlm.getState().config.apiKey).toBe('sk-persisted');
    expect(useLlm.getState().modelOptions).toEqual(['demo-model', 'model-b']);
    expect(useLlm.getState().enabled).toBe(false);
  });

  it('新协议按远程服务检查 API Key，并在本机存储中保留', () => {
    for (const protocol of ['openai-responses', 'anthropic', 'gemini'] as const) {
      expect(
        isLlmReady({
          ...DEFAULT_LLM_CONFIG,
          protocol,
          endpoint: 'https://example.com/v1',
          model: 'test-model',
          apiKey: '',
        }),
      ).toBe(false);
      expect(
        isLlmReady({
          ...DEFAULT_LLM_CONFIG,
          protocol,
          endpoint: 'https://example.com/v1',
          model: 'test-model',
          apiKey: 'sk-test',
        }),
      ).toBe(true);
    }

    resetLlmStore();
    window.localStorage.setItem(
      'drivetidy-llm',
      JSON.stringify({
        config: {
          protocol: 'anthropic',
          endpoint: 'https://api.anthropic.com',
          model: 'claude-opus-4-8',
          apiKey: 'sk-ant',
          proxy: '',
        },
        modelOptions: [],
        enabled: true,
      }),
    );
    useLlm.getState().initLlm();
    expect(useLlm.getState().config.protocol).toBe('anthropic');

    window.localStorage.setItem(
      'drivetidy-llm',
      JSON.stringify({
        config: {
          protocol: 'unknown-protocol',
          endpoint: 'https://example.com/v1',
          model: 'test-model',
          apiKey: 'sk-test',
          proxy: '',
        },
      }),
    );
    useLlm.getState().initLlm();
    expect(useLlm.getState().config.protocol).toBe('openai');
  });
});
