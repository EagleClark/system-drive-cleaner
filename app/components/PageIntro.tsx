import type { ReactNode } from 'react';

export function PageIntro(props: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-intro">
      <div className="page-intro-copy">
        <h1>{props.title}</h1>
        {props.description ? (
          <p className="page-intro-description">{props.description}</p>
        ) : null}
      </div>
      {props.actions ? (
        <div className="page-intro-actions">{props.actions}</div>
      ) : null}
    </header>
  );
}
