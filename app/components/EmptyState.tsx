import type { ReactNode } from 'react';

export function EmptyState(props: {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state${props.compact ? ' is-compact' : ''}`}>
      <div className="empty-state-icon">{props.icon}</div>
      <h2>{props.title}</h2>
      {props.description ? <p>{props.description}</p> : null}
      {props.action ? (
        <div className="empty-state-action">{props.action}</div>
      ) : null}
    </div>
  );
}
