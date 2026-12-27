const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes: number, fractionDigits?: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  let exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    UNITS.length - 1,
  );
  let value = bytes / 1024 ** exponent;
  let digits = fractionDigits ?? 2;

  // 按最大精度取整后再决定显示精度；取整后达到 1024 时进位到下一个单位，
  // 避免出现 “1024 MB”“1024 GB” 这类不规范的数字。
  for (let round = 0; round < 3; round += 1) {
    let candidateDigits = fractionDigits ?? 2;
    if (fractionDigits === undefined) {
      const roundedAtMax = Number(value.toFixed(2));
      candidateDigits =
        exponent === 0 ? 0 : roundedAtMax >= 100 ? 0 : roundedAtMax >= 10 ? 1 : 2;
    }
    const rounded = Number(value.toFixed(candidateDigits));
    if (exponent < UNITS.length - 1 && rounded >= 1024) {
      exponent += 1;
      value = bytes / 1024 ** exponent;
      continue;
    }
    digits = candidateDigits;
    break;
  }

  return `${value.toFixed(digits)} ${UNITS[exponent]}`;
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return new Intl.NumberFormat('zh-CN').format(Math.max(0, Math.round(value)));
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  return `${value.toFixed(digits)}%`;
}

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || !timestamp) {
    return '—';
  }

  return dateTimeFormatter.format(new Date(timestamp));
}

export function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return '—';
  }

  if (milliseconds < 1000) {
    const rounded = Math.round(milliseconds);
    if (rounded < 1000) {
      return `${rounded} ms`;
    }
  }

  const tenths = Math.round(milliseconds / 100) / 10;
  if (tenths < 60) {
    return `${tenths.toFixed(1)} 秒`;
  }

  const totalSeconds = Math.round(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes} 分 ${seconds} 秒`;
}

export function formatAge(days: number): string {
  if (!Number.isFinite(days) || days <= 0) {
    return '刚刚';
  }
  if (days < 30) {
    return `${Math.floor(days)} 天`;
  }
  if (days < 365) {
    return `${Math.floor(days / 30)} 个月`;
  }
  return `${(days / 365).toFixed(1)} 年`;
}

export function getErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return '操作失败，请稍后再试。';
}
