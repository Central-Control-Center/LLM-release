// Random ids shared by rooms and skills (kept apart so the two modules don't import each other).
export function newId(prefix = '') {
  let s = '';
  for (let i = 0; i < 12; i++) s += Math.floor(Math.random() * 16).toString(16);
  return prefix + s;
}
