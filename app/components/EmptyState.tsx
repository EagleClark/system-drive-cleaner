import type { ReactNode } from 'react';

export function EmptyState(props: {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state reveal">
      <div className="empty-state-icon">{props.icon}</div>
      <h3>{props.title}</h3>
      {props.description ? <p>{props.description}</p> : null}
      {props.action ? <div className="empty-state-action">{props.action}</div> : null}
    </div>
  );
}
