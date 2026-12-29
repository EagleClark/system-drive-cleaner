'use client';

import { useMemo, useState } from 'react';
import {
  ApiOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudDownloadOutlined,
  DownOutlined,
  ExperimentOutlined,
  EyeInvisibleOutlined,
  KeyOutlined,
  LinkOutlined,
  MoonOutlined,
  RollbackOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  SunOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  App,
  AutoComplete,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Switch,
} from 'antd';
import {
  apiLlmModels,
  apiLlmTest,
  apiOpenExternal,
} from '../lib/api/cleaner';
import { isTauriRuntime } from '../lib/desktop';
import {
  formatBytes,
  formatDateTime,
  getErrorMessage,
} from '../lib/format';
import { isLlmActive, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import {
  AUTO_SCAN_DAY_OPTIONS,
  LARGE_FILE_THRESHOLD_MAX_MB,
  LARGE_FILE_THRESHOLD_MIN_MB,
  normalizeLargeFileThresholdMb,
  useSettings,
} from '../lib/store/settings';
import { useUpdate } from '../lib/store/update';
import { useTheme, type ThemePreference } from '../lib/store/theme';
import { CLEANUP_RULES, RISK_META } from '../lib/rules';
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
  const excludedRuleIds = useCleanup((state) => state.excludedRuleIds);
  const setExcludedRuleIds = useCleanup((state) => state.setExcludedRuleIds);
  const cleanMode = useSettings((state) => state.cleanMode);
  const setCleanMode = useSettings((state) => state.setCleanMode);
  const autoScanDays = useSettings((state) => state.autoScanDays);
  const setAutoScanDays = useSettings((state) => state.setAutoScanDays);
  const largeFileThresholdMb = useSettings(
    (state) => state.largeFileThresholdMb,
  );
  const setLargeFileThresholdMb = useSettings(
    (state) => state.setLargeFileThresholdMb,
  );
  const autoCheckUpdates = useSettings((state) => state.autoCheckUpdates);
  const setAutoCheckUpdates = useSettings(
    (state) => state.setAutoCheckUpdates,
  );
  const appInfo = useCleanup((state) => state.appInfo);
  const themePreference = useTheme((state) => state.preference);
  const setThemePreference = useTheme((state) => state.setPreference);
  const updateChecking = useUpdate((state) => state.checking);
  const updateInstalling = useUpdate((state) => state.installing);
  const updateInfo = useUpdate((state) => state.info);
  const updateDownload = useUpdate((state) => state.download);
  const updateError = useUpdate((state) => state.error);
  const updateLastCheckedAt = useUpdate((state) => state.lastCheckedAt);
  const checkUpdate = useUpdate((state) => state.check);
  const installUpdate = useUpdate((state) => state.install);
  const isDesktop = isTauriRuntime();

  const [config, setConfig] = useState<LlmConfig>(savedConfig);
  const [enabled, setEnabled] = useState(savedEnabled);
  const [modelOptions, setModelOptions] = useState<string[]>(savedModelOptions);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [pickedModels, setPickedModels] = useState<string[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelFetchNote, setModelFetchNote] = useState('');
  const [thresholdDraft, setThresholdDraft] = useState<number | null>(
    largeFileThresholdMb,
  );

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
  const updateTransferring =
    updateDownload?.status === 'downloading' ||
    updateDownload?.status === 'verifying';
  const updateReady =
    updateDownload?.status === 'ready' &&
    updateDownload.version === updateInfo?.latestVersion;
  const updatePercent =
    updateDownload && updateDownload.totalBytes > 0
      ? Math.min(
          100,
          Math.round(
            (updateDownload.downloadedBytes / updateDownload.totalBytes) * 100,
          ),
        )
      : 0;

  const commitThreshold = () => {
    const next = normalizeLargeFileThresholdMb(thresholdDraft);
    setThresholdDraft(next);
    setLargeFileThresholdMb(next);
  };

  const handleOpenRelease = async (url: string) => {
    try {
      await apiOpenExternal(url);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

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

  const nextAutoScan = report
    ? nextAutoScanAt(report.scannedAt, autoScanDays)
    : null;
  const [now] = useState(() => Date.now());
  const nextScanText =
    autoScanDays <= 0
      ? '已关闭自动扫描（只会手动扫描）'
      : !report
        ? '首次打开应用时自动扫描'
        : isScanFresh(report.scannedAt, now, autoScanDays) &&
            nextAutoScan !== null
          ? formatDateTime(nextAutoScan)
          : '扫描结果已过期，请手动扫描';

  return (
    <div className="app-page settings-page">
      <PageIntro
        title={PAGE_TITLE}
        description="这里管理与清理相关的本机设置：AI 连接、清理偏好、外观、软件更新与系统权限。更改会立即保存到本机。"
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
            <span className="field-hint">{protocolCopy.endpointHint}</span>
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
                    {report &&
                    autoScanDays > 0 &&
                    !isScanFresh(report.scannedAt, now, autoScanDays)
                      ? '（已过期）'
                      : ''}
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

            <div className="settings-field">
              <label htmlFor="large-file-threshold">大文件阈值</label>
              <div className="threshold-input-row">
                <InputNumber
                  id="large-file-threshold"
                  className="threshold-input"
                  min={LARGE_FILE_THRESHOLD_MIN_MB}
                  max={LARGE_FILE_THRESHOLD_MAX_MB}
                  step={50}
                  value={thresholdDraft}
                  onChange={setThresholdDraft}
                  onBlur={commitThreshold}
                  onPressEnter={commitThreshold}
                  addonAfter="MB"
                  data-testid="settings-large-file-threshold"
                />
                <Button
                  size="small"
                  type="text"
                  onClick={() => {
                    setThresholdDraft(500);
                    setLargeFileThresholdMb(500);
                  }}
                  data-testid="settings-large-file-threshold-reset"
                >
                  恢复默认 500 MB
                </Button>
              </div>
              <span className="field-hint">
                用户目录中大于等于该大小的文件会进入「大文件」列表，并从 AI 候选中排除。范围 50–10240 MB；修改后重新扫描生效。
              </span>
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
                  <RollbackOutlined />
                </span>
                <div>
                  <h2>清理偏好</h2>
                </div>
              </div>
            </div>

            <div className="settings-field">
              <label id="default-clean-mode-label">默认清理方式</label>
              <Segmented
                aria-labelledby="default-clean-mode-label"
                value={cleanMode}
                onChange={(value) =>
                  setCleanMode(value as typeof cleanMode)
                }
                options={[
                  { value: 'recycle', label: '移入回收站' },
                  { value: 'permanent', label: '永久删除' },
                ]}
                data-testid="settings-clean-mode"
              />
              <span className="field-hint">
                默认移入回收站；选择永久删除时，每次清理都会要求勾选确认。
              </span>
            </div>

            <div className="settings-field">
              <label id="auto-scan-label">自动扫描</label>
              <Select<number>
                aria-labelledby="auto-scan-label"
                value={autoScanDays}
                onChange={setAutoScanDays}
                options={AUTO_SCAN_DAY_OPTIONS.map((days) => ({
                  value: days,
                  label:
                    days === 0
                      ? '从不自动扫描'
                      : days === 1
                        ? '每天检查一次'
                        : `每 ${days} 天检查一次`,
                }))}
                data-testid="settings-auto-scan"
              />
              <span className="field-hint">
                自动扫描只读取磁盘占用，不会自动清理任何文件。
              </span>
            </div>
          </section>

          <section className="panel settings-panel reveal reveal-delay-2">
            <div className="settings-panel-head">
              <div className="settings-panel-title">
                <span className="settings-icon">
                  {themePreference === 'dark' ? (
                    <MoonOutlined />
                  ) : (
                    <SunOutlined />
                  )}
                </span>
                <div>
                  <h2>外观</h2>
                </div>
              </div>
            </div>

            <div className="settings-field">
              <label id="theme-preference-label">主题</label>
              <Segmented<ThemePreference>
                aria-labelledby="theme-preference-label"
                value={themePreference}
                onChange={setThemePreference}
                options={[
                  { value: 'system', label: '跟随系统' },
                  {
                    value: 'light',
                    label: '浅色',
                    icon: <SunOutlined />,
                  },
                  {
                    value: 'dark',
                    label: '深色',
                    icon: <MoonOutlined />,
                  },
                ]}
                data-testid="settings-theme"
              />
              <span className="field-hint">
                跟随系统时，会随 Windows 的深浅色设置自动切换。
              </span>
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

      <section className="panel settings-panel settings-exclusions reveal">
        <div className="settings-panel-head">
          <div className="settings-panel-title">
            <span className="settings-icon">
              <EyeInvisibleOutlined />
            </span>
            <div>
              <h2>排除的清理项目</h2>
            </div>
          </div>
          <span className="settings-version">
            已排除 {excludedRuleIds.length} / {CLEANUP_RULES.length}
          </span>
        </div>
        <p className="field-hint settings-exclusions-hint">
          勾选表示「永不扫描、永不清理」该规则。适合想自己保留的缓存（例如开发工具缓存或回收站）。排除只会让程序少做，不会增加任何删除范围；取消排除后重新扫描即可再次看到该规则。
        </p>
        <div className="exclusion-grid">
          {CLEANUP_RULES.map((rule) => {
            const excluded = excludedRuleIds.includes(rule.id);
            return (
              <div
                key={rule.id}
                className={`exclusion-item${excluded ? ' is-excluded' : ''}`}
              >
                <Checkbox
                  checked={excluded}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? [...excludedRuleIds, rule.id]
                      : excludedRuleIds.filter((id) => id !== rule.id);
                    void setExcludedRuleIds(next).catch((error) => {
                      message.error(getErrorMessage(error));
                    });
                  }}
                  data-testid={`exclusion-${rule.id}`}
                >
                  <span className="exclusion-main">
                    <strong>{rule.title}</strong>
                    <span>
                      {RISK_META[rule.risk].label} · {rule.tags.join(' / ')}
                    </span>
                  </span>
                </Checkbox>
              </div>
            );
          })}
        </div>
      </section>

      <section
        className="panel settings-panel settings-update reveal"
        data-testid="settings-update"
      >
        <div className="settings-panel-head">
          <div className="settings-panel-title">
            <span className="settings-icon">
              <RocketOutlined />
            </span>
            <div>
              <h2>软件更新</h2>
            </div>
          </div>
          <span className="settings-version">
            v{appInfo?.version ?? updateInfo?.currentVersion ?? '—'}
          </span>
        </div>

        <div className="settings-toggle-row">
          <span>启动时自动检查更新</span>
          <Switch
            checked={autoCheckUpdates}
            onChange={setAutoCheckUpdates}
            aria-label="启动时自动检查更新"
            data-testid="settings-auto-check-updates"
          />
        </div>
        <p className="field-hint">
          通过 GitHub Releases 检查最新稳定版。下载后先校验 SHA-256，再以被动模式运行安装程序并自动重启应用。
        </p>
        {!isDesktop ? (
          <p className="field-hint">
            更新功能仅在 Windows 桌面端可用，浏览器演示模式不会联网。
          </p>
        ) : null}

        <div className="settings-update-actions">
          <Button
            icon={<CloudDownloadOutlined />}
            loading={updateChecking}
            disabled={
              !isDesktop ||
              updateChecking ||
              updateTransferring ||
              updateInstalling
            }
            onClick={() => {
              void checkUpdate();
            }}
            data-testid="settings-check-update"
          >
            检查更新
          </Button>
          {updateInfo?.htmlUrl ? (
            <Button
              type="text"
              onClick={() => {
                void handleOpenRelease(updateInfo.htmlUrl);
              }}
            >
              打开发布页
            </Button>
          ) : null}
        </div>

        {updateError ? (
          <div
            className="settings-update-error"
            role="alert"
            data-testid="settings-update-error"
          >
            {updateError}
          </div>
        ) : null}

        {updateInfo && !updateInfo.hasUpdate ? (
          <div
            className="settings-update-status"
            data-testid="settings-update-current"
          >
            当前已是最新版本（v{updateInfo.currentVersion}）
            {updateLastCheckedAt
              ? ` · ${formatDateTime(updateLastCheckedAt)} 检查`
              : ''}
          </div>
        ) : null}

        {updateInfo?.hasUpdate ? (
          <div
            className="settings-update-card"
            data-testid="settings-update-available"
          >
            <div className="settings-update-title">
              发现新版本 <strong>v{updateInfo.latestVersion}</strong>
            </div>
            {updateInfo.notes ? (
              <pre className="settings-update-notes">{updateInfo.notes}</pre>
            ) : null}
            {updateTransferring ? (
              <div
                className="settings-update-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={updatePercent}
              >
                <div className="settings-update-progress-head">
                  <span>
                    {updateDownload?.status === 'verifying'
                      ? '正在校验更新文件…'
                      : '正在下载更新…'}
                  </span>
                  <strong>{updatePercent}%</strong>
                </div>
                <div className="settings-update-progress-track">
                  <span style={{ width: `${updatePercent}%` }} />
                </div>
              </div>
            ) : null}
            {updateInstalling ? (
              <div className="settings-update-status" role="status">
                正在安装更新，应用将自动重启…
              </div>
            ) : null}
            <div className="settings-update-actions">
              {updateInfo.downloadAvailable ? (
                <Button
                  type="primary"
                  icon={<CloudDownloadOutlined />}
                  loading={updateTransferring || updateInstalling}
                  disabled={updateTransferring || updateInstalling}
                  onClick={() => {
                    void installUpdate();
                  }}
                  data-testid="settings-install-update"
                >
                  {updateReady ? '重启并安装' : '下载并安装'}
                </Button>
              ) : (
                <Button
                  type="primary"
                  onClick={() => {
                    void handleOpenRelease(updateInfo.htmlUrl);
                  }}
                >
                  前往发布页下载
                </Button>
              )}
              {updateInfo.assetSize > 0 ? (
                <span className="field-hint">
                  安装包约 {formatBytes(updateInfo.assetSize)}
                </span>
              ) : null}
            </div>
            {!updateInfo.downloadAvailable ? (
              <p className="field-hint">
                该发布没有带校验值的安装包，请从发布页手动下载安装。
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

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
