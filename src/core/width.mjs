const ESCAPES = /\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/g;
const ZERO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u;
const WIDE = /[\p{Extended_Pictographic}ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const NARROW_PICTOGRAPHIC = /[©®‼⁉™ℹ↔-↪Ⓜ▪-◾☀-☄☎☑☘-☠☢-♂♟-♦♨♻♾⚒-⚜⚠⚧⚰⚱⛈⛏-⛓⛩⛰⛱⛴⛷-⛹✂-✄✈-✉✌-✒✔-✖✝-✡✳-❇❣-❤➡⤴-⤵⬅-⬇〰〽㊗㊙]/u;

export function displayWidth(text) {
  const chars = Array.from(String(text).replace(ESCAPES, ""));
  let width = 0;
  chars.forEach((ch, i) => {
    if (ZERO_WIDTH.test(ch)) return;
    const emojiPresentation = chars[i + 1] === "️";
    if (NARROW_PICTOGRAPHIC.test(ch) && !emojiPresentation) width += 1;
    else width += WIDE.test(ch) ? 2 : 1;
  });
  return width;
}

export function wrapSegments(segments, joiner, columns) {
  if (!(columns > 0)) return segments.length ? [segments.join(joiner)] : [];
  const lines = [];
  for (const segment of segments) {
    const last = lines.length - 1;
    const joined = last >= 0 ? lines[last] + joiner + segment : null;
    if (joined !== null && displayWidth(joined) <= columns) lines[last] = joined;
    else lines.push(segment);
  }
  return lines;
}

export function clip(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}
