import { TextPlatform } from '@/lib/types';

/**
 * X 는 글자를 그냥 세지 않는다.
 *
 * docs.x.com/resources/fundamentals/counting-characters 기준으로,
 * 라틴·기호는 1이지만 한글을 포함한 CJK 와 이모지는 2로 센다. 280 제한이니
 * 한국어로는 140자가 상한이다. URL 은 길이와 상관없이 t.co 로 감싸져 23 이다.
 *
 * 이걸 모르고 "250자 이하"로 요약하면 가중치로 500이 되어 올릴 수가 없다.
 */
const CJK = [
  [0x1100, 0x11ff], [0x2e80, 0xa4cf], [0xa960, 0xa97f], [0xac00, 0xd7ff],
  [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f300, 0x1f9ff], [0x1f000, 0x1f0ff], [0x2600, 0x27bf],
];

/** X 가 URL 하나를 세는 값 */
export const X_URL_WEIGHT = 23;
/** X 한 게시물의 가중치 상한 */
export const X_MAX_WEIGHT = 280;

const URL_RE = /https?:\/\/\S+/g;

export function weightedLength(text: string): number {
  let rest = text;
  let total = 0;
  const urls = text.match(URL_RE);
  if (urls) {
    total += urls.length * X_URL_WEIGHT;
    rest = text.replace(URL_RE, '');
  }
  for (const ch of rest) {
    const cp = ch.codePointAt(0) ?? 0;
    total += CJK.some(([lo, hi]) => cp >= lo && cp <= hi) ? 2 : 1;
  }
  return total;
}

/** 그 플랫폼이 실제로 세는 방식으로 길이를 잰다 */
export function platformLength(platform: TextPlatform, text: string): number {
  return platform === 'twitter' ? weightedLength(text) : text.length;
}
