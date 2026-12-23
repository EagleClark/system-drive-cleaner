import { LoadingOutlined } from '@ant-design/icons';

export function LoadingPanel({
  label = '正在读取本机信息…',
}: {
  label?: string;
}) {
  return (
    <div className="loading-panel reveal">
      <LoadingOutlined spin />
      <span>{label}</span>
    </div>
  );
}
