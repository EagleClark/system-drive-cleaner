'use client';

import { useEffect } from 'react';
import { LoadingPanel } from '../components/LoadingPanel';

export default function ScanRedirectPage() {
  useEffect(() => {
    const query = window.location.search;
    window.location.replace(`/cleanup${query}`);
  }, []);

  return (
    <div className="app-page">
      <LoadingPanel label="正在打开扫描进度与清理建议…" />
    </div>
  );
}
