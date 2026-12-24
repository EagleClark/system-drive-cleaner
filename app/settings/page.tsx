'use client';

import { useState } from 'react';
import {
  ApiOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudDownloadOutlined,
  ExperimentOutlined,
  HistoryOutlined,
  KeyOutlined,
  LinkOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { App, AutoComplete, Button, Input, Switch } from 'antd';
import { apiLlmModels, apiLlmTest } from '../lib/api/cleaner';
import { formatDateTime, getErrorMessage } from '../lib/format';
import { isLlmActive, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import { PageIntro } from '../components/PageIntro';
import { RelaunchButton } from '../components/RelaunchButton';
import { ScanStrip } from '../components/ScanStrip';
import {
  isScanFresh,
  nextAutoScanAt,
  SCAN_AUTO_REFRESH_DAYS,
} from '../lib/scanPolicy';
import type { LlmConfig } from '../lib/types';

const PAGE_TITLE = (
  <>
    模型与边界，
    <br />
    由你掌控。
  </>
);

const PROVIDER_PRESETS: Array<{
  label: string;
  endpoint: string;
  model: string;
  note: string;
}> = [
  {
    label: 'DeepSeek',
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    note: '需要 API Key',
  },
  {
    label: 'OpenAI 兼容',
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    note: '需要 API Key',
  },
  {
    label: 'Ollama 本地',
    endpoint: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    note: '可留空 Key',
  },
];

export default function SettingsPage() {
  const { message } = App.useApp();
  const config = useLlm((state) => state.config);
  const enabled = useLlm((state) => state.enabled);
  const updateConfig = useLlm((state) => state.updateConfig);
  const setEnabled = useLlm((state) => state.setEnabled);
  const report = useCleanup((state) => state.report);
  const drive = useCleanup((state) => state.drive);
  const scanning = useCleanup((state) => state.scanning);
  const scanAll = useCleanup((state) => state.scanAll);
  const cancelScan = useCleanup((state) => state.cancelScan);

  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [modelFetchNote, setModelFetchNote] = useState('');

  const ready = isLlmReady(config);
  const active = isLlmActive(config, enabled);
  const isAdmin = Boolean(drive?.isAdmin);
  const lockedCount = report
    ? report.items.filter(
        (item) =>
          item.cleanable &&
          item.exists &&
          item.requiresAdmin &&
          !report.isAdmin &&
          item.bytes > 0,
      ).length
    : 0;

  const update = (patch: Partial<LlmConfig>) => {
    if (patch.endpoint !== undefined) {
      setModels([]);
      setModelFetchNote('');
    }
    updateConfig(patch);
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
      setModels(list);
      if (!config.model.trim() && list.length > 0) {
        update({ model: list[0] });
      }
      setModelFetchNote(`已获取 ${list.length} 个模型，可在上方输入框中选择。`);
    } catch (error) {
      const messageText = getErrorMessage(error);
      setModelFetchNote(messageText);
      message.error(messageText);
    } finally {
      setFetchingModels(false);
    }
  };

  const nextScanText = !report
    ? '首次打开应用时自动扫描'
    : isScanFresh(report.scannedAt)
      ? formatDateTime(nextAutoScanAt(report.scannedAt))
      : '扫描结果已过期，请手动扫描';

  return (
    <div className="app-page settings-page">
      <PageIntro
        eyebrow="SETTINGS"
        title={PAGE_TITLE}
        description="配置 AI 连接、扫描策略与系统权限。关于应用本身、隐私与许可证，请查看独立的“关于与隐私”页面。"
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
                <div className="panel-kicker">LLM CONNECTION</div>
                <h2>AI 研判连接</h2>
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

          <div className="settings-ai-state">
            {!ready
              ? '模型未配置完整，AI 研判保持关闭，候选查找也不会运行。'
              : active
                ? 'AI 研判已开启：扫描会查找候选，只有点击分析才会调用模型。'
                : 'AI 研判已关闭：不会查找 AI 候选，也不会调用模型。'}
          </div>

          <div className="settings-field">
            <label htmlFor="llm-endpoint">
              <ApiOutlined /> 接口地址
            </label>
            <Input
              id="llm-endpoint"
              value={config.endpoint}
              onChange={(event) => update({ endpoint: event.target.value })}
              placeholder="https://api.deepseek.com/v1"
              autoComplete="off"
              spellCheck={false}
              data-testid="llm-endpoint"
            />
            <span className="field-hint">
              填到 <code>/v1</code> 即可，程序会自动拼接 <code>/chat/completions</code>。
            </span>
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
                options={models.map((model) => ({ value: model }))}
                placeholder="deepseek-chat"
                autoComplete="off"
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
            <span className="field-hint">
              {modelFetchNote ||
                '可直接填写模型 ID，也可以从接口获取模型列表后选择。'}
            </span>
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
            <span className="field-hint">
              Key 只保存在当前设备，不会发送到 DriveTidy 的任何服务器——因为本项目没有服务器。
            </span>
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
            <span className="field-hint">
              只有在访问接口需要代理时才填写。不填时使用系统网络配置。
            </span>
          </div>

          <div className="preset-row">
            <span>常用接口</span>
            {PROVIDER_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="small"
                type="text"
                title={preset.note}
                onClick={() =>
                  update({ endpoint: preset.endpoint, model: preset.model })
                }
              >
                {preset.label}
              </Button>
            ))}
          </div>

          <div className="settings-actions">
            <span className="autosave-note">
              <CheckCircleOutlined /> 更改会立即保存在本机
            </span>
            <Button
              type="primary"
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

          <div className="settings-privacy-note">
            <LockOutlined />
            <span>
              测试连接会发送一条极短的“只回复 OK”消息。真实研判时，发送给模型的只有候选项目的元数据，
              不包含任何文件内容；路径中的用户名会被替换为 <code>%USERPROFILE%</code>。
            </span>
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
                  <div className="panel-kicker">SCAN POLICY</div>
                  <h2>扫描策略</h2>
                </div>
              </div>
            </div>

            <div className="policy-list">
              <div className="policy-row">
                <span className="policy-icon">
                  <HistoryOutlined />
                </span>
                <div>
                  <strong>手动为主</strong>
                  <span>
                    只有首次运行，或超过 {SCAN_AUTO_REFRESH_DAYS} 天未扫描时才自动扫描。
                    页面切换和普通重新打开不会重复扫描。
                  </span>
                </div>
              </div>
              <div className="policy-row">
                <span className="policy-icon">
                  <StopOutlined />
                </span>
                <div>
                  <strong>随时可停止</strong>
                  <span>扫描过程中，顶部和页面内都会出现“停止扫描”按钮。</span>
                </div>
              </div>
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
                  onClick={() => {
                    void scanAll();
                  }}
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
                  <div className="panel-kicker">SYSTEM ACCESS</div>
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

            <p className="about-copy">
              {isAdmin
                ? '当前进程拥有管理员权限，可以清理 Windows 临时目录、传递优化缓存等系统项目。'
                : '当前为标准权限。部分系统缓存会被锁定，需要在管理员权限下才能清理。'}
              {lockedCount > 0
                ? ` 当前有 ${lockedCount} 项系统清理需要管理员权限。`
                : ''}
            </p>

            {!isAdmin ? <RelaunchButton block /> : null}
            {isAdmin ? (
              <div className="settings-admin-note">
                <SafetyCertificateOutlined />
                系统清理项已解锁。
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
