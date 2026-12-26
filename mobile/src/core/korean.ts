// Korean particles after a name or phrase: "Claude가 / 피클이", "결제를 / 메일 정리를".
export function hasBatchim(s: string) {
  const t = String(s).trim().replace(/["'”’)]+$/, '');
  const c = t.slice(-1).charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 > 0;
  return /[lmnr]$/i.test(t);
}
export const subjOf = (n: string) => n + (hasBatchim(n) ? '이' : '가');
export const objOf = (n: string) => n + (hasBatchim(n) ? '을' : '를');
// 맥북으로 / 맥미니로 (ㄹ 받침은 "로")
export const byOf = (n: string) => {
  const c = n.trim().charCodeAt(n.trim().length - 1);
  return n + (hasBatchim(n) && (c - 0xac00) % 28 !== 8 ? '으로' : '로');
};
