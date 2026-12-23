'use client';

import { useState } from 'react';
import {
  ApiOutlined,
  CheckCircleOutlined,
  ExperimentOutlined,
  GithubOutlined,
  KeyOutlined,
  LinkOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { App, Button, Input, Switch } from 'antd';
import { apiLlmTest, apiOpenExternal } from '../lib/api/cleaner';
import { getErrorMessage } from '../lib/format';
import { isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import { PageIntro } from '../components/PageIntro';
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
  const appInfo = useCleanup((state) => state.appInfo);
  const report = useCleanup((state) => state.report);

  const [testing, setTesting] = useState(false);

  const ready = isLlmReady(config);

  const update = (patch: Partial<LlmConfig>) => updateConfig(patch);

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

  const openRepository = async () => {
    try {
      await apiOpenExternal('https://github.com/EagleClark/system-drive-cleaner');
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div className="app-page settings-page">
      <PageIntro
        eyebrow="SETTINGS"
        title={PAGE_TITLE}
        description="DriveTidy 不内置任何模型。填入 OpenAI 兼容接口，就能把“拿不准”的候选交给它辅助判断。"
      />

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
              <span>{enabled ? '已启用' : '已关闭'}</span>
              <Switch
                checked={enabled}
                onChange={setEnabled}
                aria-label="启用 AI 研判"
                data-testid="llm-enabled"
              />
            </div>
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
            <Input
              id="llm-model"
              value={config.model}
              onChange={(event) => update({ model: event.target.value })}
              placeholder="deepseek-chat"
              autoComplete="off"
              spellCheck={false}
              data-testid="llm-model"
            />
            <span className="field-hint">例如 deepseek-chat、qwen2.5:7b，或服务商提供的模型 ID。</span>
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
          <section className="panel settings-about reveal reveal-delay-1" id="about">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">ABOUT</div>
                <h2>关于与隐私</h2>
              </div>
              <span className="settings-version">v{appInfo?.version ?? '0.1.0'}</span>
            </div>

            <div className="about-mark">
              <span className="about-mark-icon">
                <SafetyCertificateOutlined />
              </span>
              <div>
                <strong>DriveTidy</strong>
                <span>Windows C 盘分级清理与 LLM 辅助研判工具</span>
              </div>
            </div>

            <p className="about-copy">
              本地优先：扫描、清理、历史记录都在本机完成。DriveTidy 不收集遥测，不要求登录，
              也没有中转服务器。
            </p>

            <ul className="about-list">
              <li>清理记录保存在 <code>%LOCALAPPDATA%\DriveTidy</code></li>
              <li>AI 研判只会发送候选项目的元数据，不读取文件内容</li>
              <li>任何 AI 建议都不会自动执行</li>
              <li>系统级项目只给建议，不直接删除</li>
            </ul>

            <Button
              icon={<GithubOutlined />}
              onClick={() => {
                void openRepository();
              }}
              data-testid="open-repository"
            >
              项目主页
            </Button>
          </section>

          <section className="panel settings-panel reveal reveal-delay-2">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">SAFETY</div>
                <h2>清理边界</h2>
              </div>
            </div>
            <div className="safety-mini-list">
              <div>
                <strong>安全</strong>
                <span>临时文件、可重建缓存。默认勾选，可随时改用移入回收站。</span>
              </div>
              <div>
                <strong>谨慎</strong>
                <span>更新缓存、开发工具缓存与回收站。默认不勾选，需要你确认。</span>
              </div>
              <div>
                <strong>高风险</strong>
                <span>Windows.old、休眠、WinSxS 与还原点。只给建议或系统命令。</span>
              </div>
            </div>
            {report && !report.isAdmin ? (
              <div className="settings-admin-note">
                <LockOutlined />
                当前为标准权限，部分系统清理项会被锁定。
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
