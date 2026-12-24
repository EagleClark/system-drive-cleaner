'use client';

import {
  DeleteOutlined,
  HistoryOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { AppLink } from '../components/AppLink';
import { EmptyState } from '../components/EmptyState';
import { LoadingPanel } from '../components/LoadingPanel';
import { PageIntro } from '../components/PageIntro';
import { formatBytes, formatCount, formatDateTime } from '../lib/format';
import { HISTORY_MODE_LABELS, HISTORY_SOURCE_LABELS } from '../lib/labels';
import { useCleanup } from '../lib/store/cleanup';

const PAGE_TITLE = (
  <>
    每一次清理，
    <br />
    都有迹可循。
  </>
);

export default function HistoryPage() {
  const { modal, message } = App.useApp();
  const ready = useCleanup((state) => state.ready);
  const history = useCleanup((state) => state.history);
  const clearHistory = useCleanup((state) => state.clearHistory);

  if (!ready) {
    return (
      <div className="app-page">
        <PageIntro
          eyebrow="ACTIVITY LOG"
          title={PAGE_TITLE}
          description="所有清理都只记录在本机：时间、方式、体积与项目名称。记录最多保留 100 条。"
        />
        <LoadingPanel />
      </div>
    );
  }

  const totalBytes = history.reduce((sum, entry) => sum + entry.bytes, 0);
  const totalItems = history.reduce((sum, entry) => sum + entry.itemCount, 0);
  const totalFailed = history.reduce((sum, entry) => sum + entry.failedCount, 0);
  const lastEntry = history[0];

  const handleClear = () => {
    modal.confirm({
      title: '清空本机清理记录？',
      content: '只会删除清理历史记录，不会影响磁盘上的文件，也不会恢复已经删除的内容。',
      okText: '清空记录',
      cancelText: '取消',
      okButtonProps: { danger: true },
      centered: true,
      onOk: async () => {
        await clearHistory();
        message.success('清理记录已清空。');
      },
    });
  };

  return (
    <div className="app-page history-page">
      <PageIntro
        eyebrow="ACTIVITY LOG"
        title={PAGE_TITLE}
        description="所有清理都只记录在本机：时间、方式、体积与项目名称。记录最多保留 100 条。"
        actions={
          <Button
            danger
            icon={<DeleteOutlined />}
            disabled={history.length === 0}
            onClick={handleClear}
            data-testid="clear-history"
          >
            清空记录
          </Button>
        }
      />

      <section className="history-stats reveal">
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <HistoryOutlined />
          </span>
          <div>
            <span>累计处理</span>
            <strong>{formatBytes(totalBytes)}</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <SafetyCertificateOutlined />
          </span>
          <div>
            <span>清理项目</span>
            <strong>{formatCount(totalItems)} 项</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <WarningOutlined />
          </span>
          <div>
            <span>自动跳过</span>
            <strong>{formatCount(totalFailed)} 项</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <RobotOutlined />
          </span>
          <div>
            <span>最近一次</span>
            <strong>{lastEntry ? formatDateTime(lastEntry.timestamp) : '还没有记录'}</strong>
          </div>
        </div>
      </section>

      {history.length === 0 ? (
        <EmptyState
          icon={<HistoryOutlined />}
          title="还没有清理记录"
          description="完成一次清理后，这里会留下本机历史，方便你回看当时清理了什么、释放了多少空间。"
          action={
            <AppLink href="/cleanup" className="action-link action-link-primary">
              查看清理建议
            </AppLink>
          }
        />
      ) : (
        <div className="history-list" data-testid="history-list">
          {history.map((entry, index) => (
            <article
              className="history-entry panel reveal"
              key={entry.id}
              style={{ animationDelay: `${Math.min(index, 5) * 40}ms` }}
            >
              <div className="history-entry-rail">
                <span className="history-entry-dot" />
                {index < history.length - 1 ? <span className="history-entry-line" /> : null}
              </div>

              <div className="history-entry-main">
                <div className="history-entry-head">
                  <div className="history-entry-title-line">
                    <span className="history-entry-icon">
                      {entry.source === 'ai' ? <RobotOutlined /> : <DeleteOutlined />}
                    </span>
                    <strong>{HISTORY_SOURCE_LABELS[entry.source]}</strong>
                    <span className="history-mode-chip">
                      {HISTORY_MODE_LABELS[entry.mode]}
                    </span>
                    {entry.failedCount > 0 ? (
                      <span className="history-failed">
                        <WarningOutlined /> 跳过 {formatCount(entry.failedCount)}
                      </span>
                    ) : null}
                  </div>
                  <strong className="history-entry-bytes">{formatBytes(entry.bytes)}</strong>
                </div>

                <div className="history-entry-meta">
                  <span>{formatDateTime(entry.timestamp)}</span>
                  <span className="meta-dot" />
                  <span>{formatCount(entry.itemCount)} 个项目</span>
                </div>

                {entry.titles.length > 0 ? (
                  <div className="history-entry-titles">
                    {entry.titles.slice(0, 6).map((title, titleIndex) => (
                      <span key={`${title}-${titleIndex}`}>{title}</span>
                    ))}
                    {entry.titles.length > 6 ? (
                      <span className="history-title-more">等 {entry.titles.length} 项</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="history-footnote">
        <HistoryOutlined />
        <span>
          记录保存在本机 <code>%LOCALAPPDATA%\DriveTidy\history.json</code>
          ，不会上传。浏览器演示模式下仅保存在当前页面的内存中。
        </span>
      </div>
    </div>
  );
}
