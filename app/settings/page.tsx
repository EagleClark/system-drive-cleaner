'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ApiOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  DownOutlined,
  ExperimentOutlined,
  EyeInvisibleOutlined,
  KeyOutlined,
  LinkOutlined,
  MoonOutlined,
  RocketOutlined,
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

const SETTINGS_SECTIONS = [
  { id: 'settings-ai', label: 'AI 研判', icon: <ExperimentOutlined /> },
  { id: 'settings-scan', label: '清理与扫描', icon: <SyncOutlined /> },
  { id: 'settings-appearance', label: '外观', icon: <SunOutlined /> },
  { id: 'settings-update', label: '软件更新', icon: <RocketOutlined /> },
  {
    id: 'settings-exclusions',
    label: '排除项目',
    icon: <EyeInvisibleOutlined />,
  },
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
  const [exclusionsOpen, setExclusionsOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(SETTINGS_SECTIONS[0].id);

  useEffect(() => {
    const container = document.querySelector<HTMLElement>('.app-content');
    if (!container) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const updateActive = () => {
      timer = null;
      const line =
        container.getBoundingClientRect().top +
        Math.min(container.clientHeight * 0.35, 360);
      let current = SETTINGS_SECTIONS[0].id;
      for (const section of SETTINGS_SECTIONS) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= line) {
          current = section.id;
        }
      }
      setActiveSection((previous) => (previous === current ? previous : current));
    };
    const handleScroll = () => {
      if (timer === null) {
        timer = setTimeout(updateActive, 16);
      }
    };
    timer = setTimeout(updateActive, 0);
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, []);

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

  const jumpToSection = (id: string) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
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
        description="管理 AI 研判、清理与扫描、外观、软件更新与排除规则。除模型连接需要点击保存外，其余更改会立即保存到本机。"
      />

      <ScanStrip />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          <span className="settings-nav-label">设置分类</span>
          {SETTINGS_SECTIONS.map((section) => {
            const active = activeSection === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                className={`settings-nav-item${active ? ' is-active' : ''}`}
                aria-current={active ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  jumpToSection(section.id);
                }}
                data-testid={`settings-nav-${section.id}`}
              >
                <span className="settings-nav-icon">{section.icon}</span>
                <span>{section.label}</span>
              </a>
            );
          })}
        </nav>

        <div className="settings-sections">
          <section
            id="settings-ai"
            className="panel settings-section reveal"
            aria-labelledby="settings-ai-title"
          >
            <header className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <ExperimentOutlined />
                </span>
                <div>
                  <h2 id="settings-ai-title">AI 研判</h2>
                  <p>
                    可选。接入自己的模型辅助判断拿不准的缓存与旧文件；模型只会收到元数据，不会自动勾选或删除。
                  </p>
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
            </header>

            <div className="settings-section-body">
              <div className="settings-form-grid">
                <div className="settings-field is-full">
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
                  <label htmlFor="llm-protocol">
                    <ApiOutlined /> API 协议
                  </label>
                  <Select
                    id="llm-protocol"
                    value={config.protocol}
                    options={PROTOCOL_OPTIONS}
                    onChange={(protocol) =>
                      handleProtocolChange(protocol as LlmProtocol)
                    }
                    data-testid="llm-protocol"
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
              </div>
            </div>

            <footer className="settings-section-footer">
              <span
                className={`settings-save-state${dirty ? ' is-dirty' : ''}`}
              >
                {dirty ? '有未保存的更改' : '模型设置已保存到本机'}
              </span>
              <div className="settings-footer-actions">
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
                <Button
                  type="primary"
                  icon={<CheckCircleOutlined />}
                  disabled={!dirty}
                  onClick={handleSave}
                  data-testid="llm-save-settings"
                >
                  保存设置
                </Button>
              </div>
            </footer>
          </section>

          <section
            id="settings-scan"
            className="panel settings-section reveal reveal-delay-1"
            aria-labelledby="settings-scan-title"
          >
            <header className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <SyncOutlined />
                </span>
                <div>
                  <h2 id="settings-scan-title">清理与扫描</h2>
                  <p>控制清理方式、自动扫描间隔、大文件阈值与管理员权限。</p>
                </div>
              </div>
            </header>

            <div className="settings-section-body">
              <div className="settings-list">
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong>默认清理方式</strong>
                    <span>
                      默认移入回收站；选择永久删除时，每次清理都会要求勾选确认。
                    </span>
                  </div>
                  <div className="settings-row-control">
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
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong id="auto-scan-label">自动扫描</strong>
                    <span>
                      上次扫描：{report ? formatDateTime(report.scannedAt) : '尚未扫描'}
                      {report &&
                      autoScanDays > 0 &&
                      !isScanFresh(report.scannedAt, now, autoScanDays)
                        ? '（已过期）'
                        : ''}
                      ；下次自动扫描：{nextScanText}
                      。自动扫描只读取磁盘占用，不会自动清理任何文件。
                    </span>
                  </div>
                  <div className="settings-row-control">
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
                        icon={<SyncOutlined />}
                        onClick={requestScanFlow}
                        data-testid="settings-scan-now"
                      >
                        立即扫描
                      </Button>
                    )}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong>大文件阈值</strong>
                    <span>
                      用户目录中大于等于该大小的文件会进入「大文件」列表，并从 AI 候选中排除。范围
                      50–10240 MB，修改后重新扫描生效。
                    </span>
                  </div>
                  <div className="settings-row-control">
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
                      恢复 500 MB
                    </Button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong>系统权限</strong>
                    <span>
                      {isAdmin
                        ? '当前以管理员身份运行，可以清理需要管理员权限的系统项目。'
                        : '当前为标准权限。部分系统清理项目需要管理员权限，以管理员身份重启后可处理。'}
                    </span>
                  </div>
                  <div className="settings-row-control">
                    <span
                      className={`risk-pill ${
                        isAdmin ? 'risk-pill-safe' : 'risk-pill-caution'
                      }`}
                    >
                      <span className="risk-pill-dot" />
                      {isAdmin ? '管理员模式' : '标准权限'}
                    </span>
                    {!isAdmin ? <RelaunchButton size="small" /> : null}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section
            id="settings-appearance"
            className="panel settings-section reveal reveal-delay-1"
            aria-labelledby="settings-appearance-title"
          >
            <header className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon">
                  {themePreference === 'dark' ? (
                    <MoonOutlined />
                  ) : (
                    <SunOutlined />
                  )}
                </span>
                <div>
                  <h2 id="settings-appearance-title">外观</h2>
                  <p>选择界面主题；跟随系统时会随 Windows 的深浅色设置自动切换。</p>
                </div>
              </div>
            </header>

            <div className="settings-section-body">
              <div className="settings-list">
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong id="theme-preference-label">主题</strong>
                    <span>深色主题适合夜间使用，浅色主题在强光环境下更清晰。</span>
                  </div>
                  <div className="settings-row-control">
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
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section
            id="settings-update"
            className="panel settings-section reveal"
            data-testid="settings-update"
            aria-labelledby="settings-update-title"
          >
            <header className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <RocketOutlined />
                </span>
                <div>
                  <h2 id="settings-update-title">软件更新</h2>
                  <p>
                    通过 GitHub Releases 检查最新稳定版；下载后校验 SHA-256，再以被动模式安装并自动重启应用。
                  </p>
                </div>
              </div>
              <span className="settings-version">
                v{appInfo?.version ?? updateInfo?.currentVersion ?? '—'}
              </span>
            </header>

            <div className="settings-section-body">
              <div className="settings-list">
                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong>启动时自动检查更新</strong>
                    <span>
                      应用启动时静默检查一次；发现新版本会在窗口顶部提示，不会自动下载或安装。
                    </span>
                  </div>
                  <div className="settings-row-control">
                    <Switch
                      checked={autoCheckUpdates}
                      onChange={setAutoCheckUpdates}
                      aria-label="启动时自动检查更新"
                      data-testid="settings-auto-check-updates"
                    />
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-copy">
                    <strong>更新状态</strong>
                    <span>
                      {!isDesktop
                        ? '浏览器演示模式不会联网检查更新，更新功能请在 Windows 桌面端使用。'
                        : updateLastCheckedAt
                          ? `最近检查：${formatDateTime(updateLastCheckedAt)}`
                          : '尚未检查更新。'}
                    </span>
                  </div>
                  <div className="settings-row-control">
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
                </div>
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
            </div>
          </section>

          <section
            id="settings-exclusions"
            className="panel settings-section reveal"
            aria-labelledby="settings-exclusions-title"
          >
            <header className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon">
                  <EyeInvisibleOutlined />
                </span>
                <div>
                  <h2 id="settings-exclusions-title">排除的清理项目</h2>
                  <p>
                    勾选表示「永不扫描、永不清理」该规则；排除只会让程序少做，不会增加任何删除范围。
                  </p>
                </div>
              </div>
              <span className="settings-version">
                已排除 {excludedRuleIds.length} / {CLEANUP_RULES.length}
              </span>
            </header>

            <div className="settings-section-body">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>管理排除规则</strong>
                  <span>
                    适合保留开发工具缓存、回收站等不想被清理的项目；取消排除后重新扫描即可恢复。
                  </span>
                </div>
                <div className="settings-row-control">
                  <Button
                    onClick={() => setExclusionsOpen((open) => !open)}
                    aria-expanded={exclusionsOpen}
                    aria-controls="settings-exclusions-grid"
                    data-testid="settings-exclusions-toggle"
                  >
                    {exclusionsOpen
                      ? '收起规则列表'
                      : `展开全部规则（${CLEANUP_RULES.length}）`}
                  </Button>
                </div>
              </div>

              {exclusionsOpen ? (
                <div
                  id="settings-exclusions-grid"
                  className="exclusion-grid settings-exclusions-grid"
                >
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
                              {RISK_META[rule.risk].label} ·{' '}
                              {rule.tags.join(' / ')}
                            </span>
                          </span>
                        </Checkbox>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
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
