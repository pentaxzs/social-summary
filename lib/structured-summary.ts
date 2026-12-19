import { TextPlatform } from '@/lib/types';

/**
 * Reddit 과 리멤버 결과는 제목 후보·본문·확인용 메모가 한 덩어리로 나온다.
 * 통째로 복사하면 붙여넣을 수 없어서, 올리는 데 쓰는 두 조각만 떼어낸다.
 *
 * 머리글이 조금 어긋나도 버티도록 느슨하게 읽는다. 못 찾으면 null 을
 * 돌려주고, 부르는 쪽이 전체 복사로 돌아간다.
 */

interface Shape {
  titleHeader: string;
  postHeader: string;
  /** 본문이 끝났음을 알리는 줄머리들 */
  stops: string[];
  /** 추천 제목을 가리키는 줄머리 (리멤버) */
  pickPrefix?: string;
}

const SHAPES: Partial<Record<TextPlatform, Shape>> = {
  reddit: {
    titleHeader: 'TITLES',
    postHeader: 'POST',
    stops: ['LINKS', 'WHAT CHANGED', 'NOTICE', '---'],
  },
  clien: {
    titleHeader: '제목',
    postHeader: '본문',
    stops: ['---', '확인할 점'],
  },
  remember: {
    titleHeader: '제목',
    postHeader: '게시글',
    stops: ['---', '핵심 메시지', '공감 포인트', '바뀐 것', '적용한 장치'],
    pickPrefix: '추천',
  },
};

export function hasStructuredParts(platform: TextPlatform): boolean {
  return platform in SHAPES;
}

function findHeader(lines: string[], header: string): number {
  return lines.findIndex((l) => l.trim() === header);
}

function extractPost(lines: string[], shape: Shape): string | null {
  const at = findHeader(lines, shape.postHeader);
  if (at < 0) return null;

  const out: string[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (shape.stops.some((s) => t === s || t.startsWith(s))) break;
    out.push(lines[i]);
  }
  const post = out.join('\n').trim();
  return post || null;
}

/** "3. 경험형 — 제목" → "제목" */
function cleanTitle(line: string): string {
  return line
    .replace(/^\s*\d+[.)]\s*/, '')
    .replace(/^[^—\-:]{1,12}\s*[—–]\s*/, '')
    .replace(/^["'“]|["'”]$/g, '')
    .trim();
}

function extractTitle(lines: string[], shape: Shape): string | null {
  let at = findHeader(lines, shape.titleHeader);
  // 예전 형식("제목 후보")도 읽어 준다
  if (at < 0 && shape.titleHeader === '제목') at = findHeader(lines, '제목 후보');
  if (at < 0) return null;

  const numbered: Array<{ n: number; line: string }> = [];
  let picked: number | null = null;

  for (let i = at + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (shape.pickPrefix && t.startsWith(shape.pickPrefix)) {
      const m = t.match(/(\d+)/);
      if (m) picked = Number(m[1]);
      continue;
    }
    const m = t.match(/^(\d+)[.)]\s*(.+)$/);
    if (m) {
      numbered.push({ n: Number(m[1]), line: t });
      continue;
    }
    if (numbered.length) break; // 목록이 끝났다
  }

  // 후보 목록이 아니라 제목 한 줄만 있는 경우
  if (!numbered.length) {
    const first = lines.slice(at + 1).find((l) => l.trim());
    return first ? cleanTitle(first) || null : null;
  }

  const chosen = (picked !== null && numbered.find((x) => x.n === picked)) || numbered[0];
  return cleanTitle(chosen.line) || null;
}

export function parseStructured(
  platform: TextPlatform,
  text: string,
): { title: string | null; post: string | null } {
  const shape = SHAPES[platform];
  if (!shape) return { title: null, post: null };
  const lines = text.split('\n');
  return { title: extractTitle(lines, shape), post: extractPost(lines, shape) };
}
