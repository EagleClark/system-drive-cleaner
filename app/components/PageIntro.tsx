import type { ReactNode } from 'react';

export function PageIntro(props: {
  eyebrow: string;
  title: ReactNode;
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-intro reveal">
      <div className="page-intro-copy">
        <div className="eyebrow">{props.eyebrow}</div>
        <h1>{props.title}</h1>
        <p>{props.description}</p>
      </div>
      {props.actions ? <div className="page-intro-actions">{props.actions}</div> : null}
    </header>
  );
}
