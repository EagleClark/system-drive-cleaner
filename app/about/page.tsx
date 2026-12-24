'use client';

import {
  CodeOutlined,
  GithubOutlined,
  HeartOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { PageIntro } from '../components/PageIntro';
import { apiOpenExternal } from '../lib/api/cleaner';
import { getErrorMessage } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';

const PAGE_TITLE = (
  <>
    开源、透明，
    <br />
    也把边界说清楚。
  </>
);

const REPOSITORY = 'https://github.com/EagleClark/system-drive-cleaner';

export default function AboutPage() {
  const { message } = App.useApp();
  const appInfo = useCleanup((state) => state.appInfo);

  const openRepository = async () => {
    try {
      await apiOpenExternal(REPOSITORY);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div className="app-page about-page">
      <PageIntro
        eyebrow="ABOUT"
        title={PAGE_TITLE}
        description="DriveTidy 是一个采用 MIT 许可证的本地工具。这里说明版本、隐私边界、清理原则与项目来源。"
      />

      <div className="about-grid">
        <section className="panel about-hero reveal">
          <div className="about-hero-top">
            <div className="about-mark">
              <span className="about-mark-icon">
                <SafetyCertificateOutlined />
              </span>
              <div>
                <strong>DriveTidy</strong>
                <span>Windows C 盘分级清理与 LLM 辅助研判工具</span>
              </div>
            </div>
            <span className="settings-version">v{appInfo?.version ?? '0.6.0'}</span>
          </div>

          <p className="about-copy about-lead">
            把 C 盘清理拆成“可放心清理、建议先确认、谨慎处理”三层，默认只勾选安全项；
            拿不准的文件，再交给你自己配置的 LLM。DriveTidy 没有账号系统、没有遥测、没有中转服务器，
            扫描与清理都在本机完成。
          </p>

          <ul className="about-list">
            <li>
              <strong>项目主页</strong>：{REPOSITORY.replace('https://', '')}
            </li>
            <li>
              <strong>开源许可证</strong>：MIT License
            </li>
            <li>
              <strong>技术栈</strong>：Tauri 2 + Rust + Next.js 16 + React 19 + Ant Design
            </li>
            <li>
              <strong>适用平台</strong>：Windows 10 / 11
            </li>
          </ul>

          <div className="about-hero-actions">
            <Button
              type="primary"
              icon={<GithubOutlined />}
              onClick={() => {
                void openRepository();
              }}
              data-testid="open-repository"
            >
              查看项目主页
            </Button>
          </div>
        </section>

        <div className="about-side">
          <section className="panel about-panel reveal reveal-delay-1">
            <div className="panel-kicker">PRIVACY</div>
            <h2>隐私与数据</h2>
            <ul className="about-list">
              <li>
                清理记录保存在本机 <code>%LOCALAPPDATA%\DriveTidy</code>，最多保留 100 条。
              </li>
              <li>
                AI 研判只发送候选项目的元数据；路径中的用户名会替换为{' '}
                <code>%USERPROFILE%</code>，不会读取或上传文件内容。
              </li>
              <li>
                大目录按目录树逐层展开；只有点击某个节点的 AI 按钮，才会发送该节点的直接子项（最多前 24 大项）。
              </li>
              <li>
                API Key 只保存在本机 WebView 的 localStorage 中，不会发送到 DriveTidy 服务器。
              </li>
              <li>
                模型列表与“不处理清单”也只保存在本机 WebView 的 localStorage 中，不会上传。
              </li>
              <li>不收集遥测，不要求登录，没有 DriveTidy 自营服务器。</li>
              <li>任何 AI 建议都不会自动勾选或删除，必须由你确认。</li>
            </ul>
            <div className="about-privacy-note">
              <LockOutlined />
              <span>你的文件始终留在本机。</span>
            </div>
          </section>

          <section className="panel about-panel reveal reveal-delay-2">
            <div className="panel-kicker">LICENSE &amp; BOUNDARIES</div>
            <h2>许可证与使用边界</h2>
            <div className="about-list about-boundaries">
              <div>
                <CodeOutlined />
                <span>
                  代码以 MIT License 开源。你可以查看、修改与分发，但需保留版权与许可声明。
                </span>
              </div>
              <div>
                <SafetyCertificateOutlined />
                <span>
                  Windows.old、休眠文件、WinSxS 与系统还原点只提供建议，不会在应用内自动删除。
                </span>
              </div>
              <div>
                <HeartOutlined />
                <span>
                  本项目按“现状”提供，不附带任何明示或暗示的担保；清理前请确认项目用途并自行备份重要数据。
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
