'use client';

import { useMemo, useState } from 'react';
import {
  ApiOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudDownloadOutlined,
  DownOutlined,
  ExperimentOutlined,
  KeyOutlined,
  LinkOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { App, AutoComplete, Button, Checkbox, Input, Modal, Select, Switch } from 'antd';
import { apiLlmModels, apiLlmTest } from '../lib/api/cleaner';
import { formatDateTime, getErrorMessage } from '../lib/format';
import { isLlmActive, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import { requestScanFlow } from '../lib/scanFlow';
import { LoadingPanel } from '../components/LoadingPanel';
import { PageIntro } from '../components/PageIntro';
import { RelaunchButton } from '../components/RelaunchButton';
import { ScanStrip } from '../components/ScanStrip';
import {
  isScanFresh,
  nextAutoScanAt,
} from '../lib/scanPolicy';
import type { LlmConfig, LlmProtocol } from '../lib/types';

const PAGE_TITLE = '设置';

const PROTOCOL_DEFAULTS: Record<
  LlmProtocol,
  { endpoint: string; model: string; placeholder: string; endpointHint: string }
> = {
  openai: {
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    placeholder: 'https://api.deepseek.com/v1',
    endpointHint: '填到 /v1 即可，程序会自动拼接 /chat/completions 与 /models。兼容 DeepSeek 等服务。',
  },
  'openai-responses': {
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    placeholder: 'https://api.openai.com/v1',
    endpointHint: '填到 /v1 即可，程序会使用 /responses 与 /models。',
  },
  anthropic: {
    endpoint: 'https://api.anthropic.com',
    model: 'claude-opus-4-8',
    placeholder: 'https://api.anthropic.com',
    endpointHint: '填到服务根地址即可，程序会使用 /v1/messages 与 /v1/models。',
  },
  gemini: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    placeholder: 'https://generativelanguage.googleapis.com/v1beta',
    endpointHint: '填到 /v1beta 或服务根地址，程序会拼接 /models/{model}:generateContent 与 /models。',
  },
  ollama: {
    endpoint: 'http://localhost:11434',
    model: '',
    placeholder: 'http://localhost:11434',
    endpointHint: '填 Ollama 服务根地址，程序会使用 /api/chat 与 /api/tags。',
  },
};

const PROTOCOL_OPTIONS = [
  { value: 'openai', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic Messages' },
  { value: 'gemini', label: 'Gemini API' },
  { value: 'ollama', label: 'Ollama 原生' },
];

export default function SettingsPage() {
  const initialized = useLlm((state) => state.initialized);

  if (!initialized) {
    return (
      <div className="app-page settings-page">
        <PageIntro title={PAGE_TITLE} />
        <LoadingPanel />
      </div>
    );
  }

  return <SettingsForm />;
}

function SettingsForm() {
  const { message } = App.useApp();
  const savedConfig = useLlm((state) => state.config);
  const savedEnabled = useLlm((state) => state.enabled);
  const savedModelOptions = useLlm((state) => state.modelOptions);
  const updateConfig = useLlm((state) => state.updateConfig);
  const persistModelOptions = useLlm((state) => state.setModelOptions);
  const persistEnabled = useLlm((state) => state.setEnabled);
  const report = useCleanup((state) => state.report);
  const drive = useCleanup((state) => state.drive);
  const scanning = useCleanup((state) => state.scanning);
  const cancelScan = useCleanup((state) => state.cancelScan);

  const [config, setConfig] = useState<LlmConfig>(savedConfig);
  const [enabled, setEnabled] = useState(savedEnabled);
  const [modelOptions, setModelOptions] = useState<string[]>(savedModelOptions);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [pickedModels, setPickedModels] = useState<string[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelFetchNote, setModelFetchNote] = useState('');

  const ready = isLlmReady(config);
  const active = isLlmActive(config, enabled);
  const dirty = useMemo(
    () =>
      JSON.stringify({ config, enabled, modelOptions }) !==
      JSON.stringify({
        config: savedConfig,
        enabled: savedEnabled,
        modelOptions: savedModelOptions,
      }),
    [
      config,
      enabled,
      modelOptions,
      savedConfig,
      savedEnabled,
      savedModelOptions,
    ],
  );
  const isAdmin = Boolean(drive?.isAdmin);

  const update = (patch: Partial<LlmConfig>) => {
    if (patch.endpoint !== undefined || patch.protocol !== undefined) {
      setFetchedModels([]);
      setPickedModels([]);
      setModelPickerOpen(false);
      setModelFetchNote('');
    }
    setConfig((current) => ({ ...current, ...patch }));
  };

  const handleProtocolChange = (protocol: LlmProtocol) => {
    const previous = PROTOCOL_DEFAULTS[config.protocol];
    const next = PROTOCOL_DEFAULTS[protocol];
    const usingDefaultEndpoint =
      !config.endpoint.trim() || config.endpoint.trim() === previous.endpoint;

    setModelOptions([]);
    update({
      protocol,
      model: usingDefaultEndpoint ? next.model : '',
      ...(usingDefaultEndpoint
        ? { endpoint: next.endpoint }
        : {}),
    });
  };

  const handleSave = () => {
    updateConfig(config);
    persistModelOptions(modelOptions);
    persistEnabled(enabled);
    message.success('模型设置已保存');
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const result = await apiLlmTest(config);
      message.success(result);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelFetchNote('');
    try {
      const list = await apiLlmModels(config);
      const current = config.model.trim();
      setFetchedModels(list);
      setPickedModels(
        list.filter(
          (model) => model === current || modelOptions.includes(model),
        ),
      );
      setModelPickerOpen(true);
      setModelFetchNote(`已获取 ${list.length} 个模型，请勾选要加入列表的模型。`);
    } catch (error) {
      const messageText = getErrorMessage(error);
      setModelFetchNote(messageText);
      message.error(messageText);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSaveModels = () => {
    const selected = fetchedModels.filter((model) =>
      pickedModels.includes(model),
    );
    setModelOptions(selected);
    if (!config.model.trim() && selected.length > 0) {
      update({ model: selected[0] });
    }
    setModelPickerOpen(false);
    setModelFetchNote(
      selected.length > 0
        ? `已把 ${selected.length} 个模型加入列表。`
        : '模型列表已清空，仍可手动输入模型 ID。',
    );
    message.success(
      selected.length > 0
        ? `模型列表已更新（${selected.length} 个），保存后生效`
        : '模型列表已清空',
    );
  };

  const handleCancelModelPicker = () => {
    setModelPickerOpen(false);
    setModelFetchNote(
      fetchedModels.length > 0
        ? `已获取 ${fetchedModels.length} 个模型，模型列表未修改。`
        : modelFetchNote,
    );
  };

  const allPicked =
    fetchedModels.length > 0 && pickedModels.length === fetchedModels.length;
  const somePicked = pickedModels.length > 0 && !allPicked;
  const protocolCopy = PROTOCOL_DEFAULTS[config.protocol];

  const togglePickedModel = (model: string, checked: boolean) => {
    setPickedModels((current) =>
      checked
        ? Array.from(new Set([...current, model]))
        : current.filter((item) => item !== model),
    );
  };

  const toggleAllPicked = (checked: boolean) => {
    setPickedModels(checked ? [...fetchedModels] : []);
  };

  const nextScanText = !report
    ? '首次打开应用时自动扫描'
    : isScanFresh(report.scannedAt)
      ? formatDateTime(nextAutoScanAt(report.scannedAt))
      : '扫描结果已过期，请手动扫描';

  return (
    <div className="app-page settings-page">
      <PageIntro
        title={PAGE_TITLE}
      />

      <ScanStrip />

      <div className="settings-grid">
        <section className="panel settings-panel reveal">
          <div className="settings-panel-head">
            <div className="settings-panel-title">
              <span className="settings-icon">
                <ExperimentOutlined />
              </span>
              <div>
                <h2>模型设置</h2>
              </div>
            </div>
            <div className="settings-switch">
              <span>{!ready ? '未配置模型' : active ? '已启用' : '已关闭'}</span>
              <Switch
                checked={active}
                disabled={!ready}
                onChange={setEnabled}
                aria-label="启用 AI 研判"
                data-testid="llm-enabled"
              />
            </div>
          </div>

          <div className="settings-field">
            <label htmlFor="llm-protocol">
              <ApiOutlined /> API 协议
            </label>
            <Select
              id="llm-protocol"
              value={config.protocol}
              options={PROTOCOL_OPTIONS}
              onChange={(protocol) => handleProtocolChange(protocol as LlmProtocol)}
              data-testid="llm-protocol"
            />
          </div>

          <div className="settings-field">
            <label htmlFor="llm-endpoint">
              <ApiOutlined /> 接口地址
            </label>
            <Input
              id="llm-endpoint"
              value={config.endpoint}
              onChange={(event) => update({ endpoint: event.target.value })}
              placeholder={protocolCopy.placeholder}
              autoComplete="off"
              spellCheck={false}
              data-testid="llm-endpoint"
            />
          </div>

          <div className="settings-field">
            <label htmlFor="llm-model">
              <SettingOutlined /> 模型名称
            </label>
            <div className="model-fetch-row">
              <AutoComplete
                id="llm-model"
                value={config.model}
                onChange={(value) => update({ model: value })}
                options={modelOptions.map((model) => ({ value: model }))}
                placeholder="从模型列表选择，或手动输入模型 ID"
                autoComplete="off"
                suffix={
                  <span className="model-arrow" data-testid="llm-model-arrow">
                    <DownOutlined />
                  </span>
                }
                className="model-autocomplete"
                data-testid="llm-model"
              />
              <Button
                icon={<CloudDownloadOutlined />}
                loading={fetchingModels}
                disabled={!config.endpoint.trim()}
                onClick={() => {
                  void handleFetchModels();
                }}
                data-testid="llm-fetch-models"
              >
                获取模型列表
              </Button>
            </div>
            {modelFetchNote ? (
              <span className="field-hint">{modelFetchNote}</span>
            ) : null}
          </div>

          <div className="settings-field">
            <label htmlFor="llm-api-key">
              <KeyOutlined /> API Key
            </label>
            <Input.Password
              id="llm-api-key"
              value={config.apiKey}
              onChange={(event) => update({ apiKey: event.target.value })}
              placeholder="sk-…（本地模型可留空）"
              autoComplete="new-password"
              spellCheck={false}
              data-testid="llm-api-key"
            />
          </div>

          <div className="settings-field">
            <label htmlFor="llm-proxy">
              <LinkOutlined /> 网络代理（可选）
            </label>
            <Input
              id="llm-proxy"
              value={config.proxy}
              onChange={(event) => update({ proxy: event.target.value })}
              placeholder="http://127.0.0.1:7897"
              autoComplete="off"
              spellCheck={false}
              data-testid="llm-proxy"
            />
          </div>

          <div className="settings-actions">
            <Button
              type="primary"
              icon={<CheckCircleOutlined />}
              disabled={!dirty}
              onClick={handleSave}
              data-testid="llm-save-settings"
            >
              保存设置
            </Button>
            <Button
              icon={<ApiOutlined />}
              loading={testing}
              disabled={!ready}
              onClick={() => {
                void handleTest();
              }}
              data-testid="llm-test-button"
            >
              测试连接
            </Button>
          </div>
        </section>

        <div className="settings-side">
          <section className="panel settings-panel reveal reveal-delay-1">
            <div className="settings-panel-head">
              <div className="settings-panel-title">
                <span className="settings-icon">
                  <SyncOutlined />
              </span>
              <div>
                <h2>扫描策略</h2>
              </div>
              </div>
            </div>

            <div className="policy-list">
              <div className="policy-row">
                <span className="policy-icon">
                  <ClockCircleOutlined />
                </span>
                <div>
                  <strong>上次扫描</strong>
                  <span>
                    {report ? formatDateTime(report.scannedAt) : '尚未扫描'}
                    {report && !isScanFresh(report.scannedAt) ? '（已过期）' : ''}
                  </span>
                </div>
              </div>
              <div className="policy-row">
                <span className="policy-icon">
                  <ClockCircleOutlined />
                </span>
                <div>
                  <strong>下次自动扫描</strong>
                  <span>{nextScanText}</span>
                </div>
              </div>
            </div>

            <div className="scan-policy-actions">
              {scanning ? (
                <Button
                  danger
                  icon={<StopOutlined />}
                  onClick={cancelScan}
                  data-testid="settings-cancel-scan"
                >
                  停止扫描
                </Button>
              ) : (
                <Button
                  type="primary"
                  ghost
                  icon={<SyncOutlined />}
                  onClick={requestScanFlow}
                  data-testid="settings-scan-now"
                >
                  立即扫描
                </Button>
              )}
            </div>
          </section>

          <section className="panel settings-panel reveal reveal-delay-2">
            <div className="settings-panel-head">
              <div className="settings-panel-title">
                <span className="settings-icon">
                  <SafetyCertificateOutlined />
                </span>
                <div>
                  <h2>系统权限</h2>
                </div>
              </div>
              <span
                className={`risk-pill ${
                  isAdmin ? 'risk-pill-safe' : 'risk-pill-caution'
                }`}
              >
                <span className="risk-pill-dot" />
                {isAdmin ? '管理员模式' : '标准权限'}
              </span>
            </div>

            {!isAdmin ? <RelaunchButton block /> : null}
          </section>
        </div>
      </div>

      <Modal
        open={modelPickerOpen}
        title="选择要加入列表的模型"
        centered
        width={540}
        destroyOnHidden
        onCancel={handleCancelModelPicker}
        footer={
          <>
            <Button onClick={handleCancelModelPicker}>取消</Button>
            <Button
              type="primary"
              onClick={handleSaveModels}
              data-testid="llm-save-models"
            >
              加入列表
            </Button>
          </>
        }
      >
        <div data-testid="llm-model-picker">
          <div className="model-picker-toolbar">
            <Checkbox
              checked={allPicked}
              indeterminate={somePicked}
              onChange={(event) => toggleAllPicked(event.target.checked)}
            >
              全选（{fetchedModels.length}）
            </Checkbox>
            <span>已选 {pickedModels.length} 个</span>
          </div>
          <div className="model-picker-list">
            {fetchedModels.map((model) => (
              <Checkbox
                key={model}
                checked={pickedModels.includes(model)}
                onChange={(event) =>
                  togglePickedModel(model, event.target.checked)
                }
              >
                <span className="model-picker-id">{model}</span>
              </Checkbox>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
