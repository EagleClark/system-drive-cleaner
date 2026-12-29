'use client';

import Image from 'next/image';
import {
  CodeOutlined,
  GithubOutlined,
  GlobalOutlined,
  HeartOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { PageIntro } from '../components/PageIntro';
import { apiOpenExternal } from '../lib/api/cleaner';
import { getErrorMessage } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';

const REPOSITORY = 'https://github.com/EagleClark/system-drive-cleaner';
const AUTHOR_BLOG = 'https://eagle90.com';

export default function AboutPage() {
  const { message } = App.useApp();
  const appInfo = useCleanup((state) => state.appInfo);

  const openExternal = async (url: string) => {
    try {
      await apiOpenExternal(url);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div className="app-page about-page">
      <PageIntro
        title="关于与隐私"
        actions={
          <div className="about-links">
            <span className="settings-version">
            v{appInfo?.version ?? '0.14.1'}
            </span>
            <Button
              type="primary"
              icon={<GithubOutlined />}
              onClick={() => {
                void openExternal(REPOSITORY);
              }}
              data-testid="open-repository"
            >
              GitHub
            </Button>
            <Button
              icon={<GlobalOutlined />}
              onClick={() => {
                void openExternal(AUTHOR_BLOG);
              }}
              data-testid="open-author-blog"
            >
              作者博客
            </Button>
          </div>
        }
      />

      <section className="panel about-hero reveal">
        <div className="about-hero-top">
          <div className="about-mark">
            <span className="about-mark-icon">
              <Image
                src="/app-icon.png"
                alt="C: 删删乐"
                width={34}
                height={34}
              />
            </span>
            <div>
              <strong>C: 删删乐</strong>
              <span>C: PurgePop · 正式名称 C盘删删乐 / C-Drive PurgePop</span>
            </div>
          </div>
        </div>
        <p className="about-copy about-lead">
          本地优先的 Windows C 盘清理工具。按安全等级给出建议，谨慎确认后再清理；AI 只作为辅助研判。
        </p>
      </section>

      <div className="about-grid">
        <section className="panel about-panel reveal">
          <h2>隐私与数据</h2>
          <ul className="about-list">
            <li>
              清理记录保存在本机 <code>%LOCALAPPDATA%\PurgePop</code>，最多保留 100 条。旧版
              DriveTidy 的记录会在首次启动时自动迁移。
            </li>
            <li>
              AI 研判只发送清理建议项与候选项目的元数据；路径中的用户名会替换为{' '}
              <code>%USERPROFILE%</code>，不会读取或上传文件内容。
            </li>
            <li>目录树按批次研判直接子项，模型只会收到当前批次的元数据。</li>
            <li>
              API Key 只保存在本机 WebView 的 localStorage 中，不会发送到 C: PurgePop 服务器。
            </li>
            <li>
              模型列表与“不处理清单”也只保存在本机 WebView 的 localStorage 中，不会上传。
            </li>
            <li>
              清理偏好、主题、自动扫描间隔与排除的清理项目同样只保存在本机；排除项保存在{' '}
              <code>%LOCALAPPDATA%\PurgePop\exclusions.json</code>。
            </li>
            <li>不收集遥测，不要求登录，没有 C: PurgePop 自营服务器。</li>
            <li>任何 AI 建议都不会自动勾选或删除，必须由你确认。</li>
          </ul>
        </section>

        <section className="panel about-panel reveal reveal-delay-1">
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
  );
}
