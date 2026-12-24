import type { ReactNode } from 'react';

export function PageIntro(props: {
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-intro reveal">
      <div className="page-intro-copy">
        <h1>{props.title}</h1>
      </div>
      {props.actions ? <div className="page-intro-actions">{props.actions}</div> : null}
    </header>
  );
}
