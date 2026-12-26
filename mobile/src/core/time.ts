// "방금", "3분 전", "어제", "12월 9일"
export function ago(iso?: string) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  const d = Date.now() - t;
  if (!isFinite(d)) return '';
  if (d < 60_000) return '방금';
  if (d < 3600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86400_000) return `${Math.floor(d / 3600_000)}시간 전`;
  if (d < 2 * 86400_000) return '어제';
  const dt = new Date(t);
  return `${dt.getMonth() + 1}월 ${dt.getDate()}일`;
}
