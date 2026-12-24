'use client';

import { useEffect } from 'react';
import { LoadingPanel } from '../components/LoadingPanel';

export default function AiReviewRedirectPage() {
  useEffect(() => {
    window.location.replace(`/cleanup${window.location.search}`);
  }, []);

  return (
    <div className="app-page">
      <LoadingPanel />
    </div>
  );
}
