/**
 * 사진 카드 #2 렌더.
 *
 * #1 과 다른 점이 많아 코드를 섞지 않았다.
 * · 1080×1350 세로 (4:5). #1 은 정사각이다
 * · 사진이 전체 폭을 쓰지 않고 둥근 모서리 카드로 여백 안에 들어간다
 * · 글이 사진 위에 온다. #1 은 사진이 위다
 * · 장마다 배경 톤과 강조색이 돌아간다
 * · 마무리 장을 따로 붙이지 않는다. 마지막 장이 곧 마무리다
 */
import { PHOTO_HEAD_FONT, PHOTO_BODY_FONT } from '@/lib/fonts';
import { parseHeadline, stripEmphasis, TextRun } from '@/lib/handwriting';
import {
  PROFILE,
  drawFollowCard,
  followCardHeight,
  type FollowCardOptions,
} from '@/lib/photo-canvas';

export const W = 1080;
export const H = 1350;
export const PAD = 72;
const TEXT_W = W - PAD * 2;

export const INK = '#15171a';
export const INK_SOFT = '#5b6168';
export const INK_FAINT = '#9aa1a8';

/* ─── 색 ─── */

/** 강조색을 흰색에 섞어 아주 옅은 배경 톤을 만든다 */
export function tintOf(hex: string, amount = 0.07): string {
  const n = hex.replace('#', '');
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  const mix = (c: number) => Math.round(255 - (255 - c) * amount);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/* ─── 글자 ─── */

/**
 * 빈 줄은 버리지 않고 빈 문자열로 남긴다. 그려줄 때 문단 사이 숨으로 쓴다.
 * 전에는 걸러내서, 소개와 안내가 한 문단처럼 붙어 읽혔다.
 */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\\n/g, '\n').split('\n')) {
    if (!para.trim()) { out.push(''); continue; }
    let line = '';
    for (const word of para.trim().split(/\s+/)) {
      const probe = line ? `${line} ${word}` : word;
      if (ctx.measureText(probe).width <= maxWidth) { line = probe; continue; }
      if (line) out.push(line);
      line = word;
    }
    if (line) out.push(line);
  }
  // 앞뒤에 붙은 빈 줄은 숨이 아니라 군더더기다
  while (out.length && !out[0]) out.shift();
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

interface EmChar { ch: string; em: boolean }

/** 강조 표시를 글자마다 들고 다니며 줄을 나눈다 */
function wrapEm(
  ctx: CanvasRenderingContext2D,
  runs: TextRun[][],
  maxWidth: number,
): EmChar[][] {
  const out: EmChar[][] = [];
  for (const lineRuns of runs) {
    const chars: EmChar[] = [];
    for (const run of lineRuns) for (const ch of run.text) chars.push({ ch, em: run.emphasis });

    let line: EmChar[] = [];
    let width = 0;
    let lastSpace = -1;
    for (const c of chars) {
      const w = ctx.measureText(c.ch).width;
      if (width + w > maxWidth && line.length) {
        if (lastSpace > 0) {
          out.push(line.slice(0, lastSpace));
          line = line.slice(lastSpace + 1);
          width = line.reduce((a, x) => a + ctx.measureText(x.ch).width, 0);
        } else {
          out.push(line); line = []; width = 0;
        }
        lastSpace = -1;
      }
      if (c.ch === ' ') lastSpace = line.length;
      line.push(c);
      width += w;
    }
    if (line.length) out.push(line);
  }
  return out;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ─── 조각들 ─── */

/** 좌상단 알약 배지 */
function drawBadge(ctx: CanvasRenderingContext2D, text: string, accent: string, y: number): number {
  const size = 26;
  const h = 56;
  ctx.font = `${size}px "${PHOTO_HEAD_FONT}"`;
  const w = ctx.measureText(text).width + 64;

  ctx.save();
  roundRectPath(ctx, PAD, y, w, h, h / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, PAD + 32, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  return h;
}

/** 우상단 01 / 04 */
function drawCount(ctx: CanvasRenderingContext2D, index: number, total: number, y: number) {
  ctx.font = `26px "${PHOTO_HEAD_FONT}"`;
  ctx.fillStyle = INK_FAINT;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`,
    W - PAD, y + 28);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** 우하단 점 페이지네이션. 지금 장만 길쭉하다 */
function drawDots(ctx: CanvasRenderingContext2D, index: number, total: number, cy: number, accent: string) {
  const r = 7;
  const gap = 14;
  const wide = 34;
  const widths = Array.from({ length: total }, (_, i) => (i === index ? wide : r * 2));
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * (total - 1);

  let x = W - PAD - totalW;
  widths.forEach((w, i) => {
    ctx.beginPath();
    roundRectPath(ctx, x, cy - r, w, r * 2, r);
    ctx.fillStyle = i === index ? accent : 'rgba(21,23,26,0.14)';
    ctx.fill();
    x += w + gap;
  });
}

/** 둥근 모서리 사진. 없으면 톤으로 채운다 */
function drawPhoto(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  accent: string,
  y: number,
  h: number,
) {
  const x = PAD;
  const w = TEXT_W;
  const r = 26;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.16;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();

  // 흐린 테두리 한 겹 — 밝은 사진이 배경에 녹지 않게 한다
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = 'rgba(21,23,26,0.06)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/* ─── 한 장 ─── */

export interface Photo2Draw {
  badge: string;
  headline: string;
  body: string;
  series: string;
  index: number;
  total: number;
  accent: string;
  image: HTMLImageElement | null;
  /**
   * 마지막 팔로우 장. 그림 자리에 팔로우 카드를 놓는다.
   * #1 의 마무리 장은 정사각이라 그대로 못 쓰고, 같은 문구와 같은
   * 팔로우 카드만 가져와 이 카드의 틀에 맞춰 다시 앉힌다.
   */
  follow?: boolean;
}

/**
 * 마지막 팔로우 장에 들어갈 글.
 *
 * #1 의 문구를 그대로 쓰지 않는다. 이 카드는 인스타그램 말고 페이스북이나
 * 스레드에도 올라가고, 거기서는 링크도 핸들도 못 쓴다. 그래서 어디서든
 * 통하는 길을 적는다 — 프로필 링크로 가거나, 이름으로 검색하거나.
 *
 * 시키는 행동은 구독 하나다. 아래 카드에서 팔로우 버튼을 뺀 것도 같은
 * 이유다 (FOLLOW_CARD). 한 장에서 팔로우와 구독을 같이 시키면 둘 다 놓친다.
 *
 * 한 줄이 너무 길면 모바일에서 한눈에 안 들어와 두 줄씩 끊어 둔다.
 */
export const FOLLOW_SLIDE = {
  badge: `${PROFILE.handle} · 뉴스레터`,
  headline: '다음 회의실 이야기도\n*놓치지 않으려면*',
  body: '프로필 링크를 눌러 뉴스레터를 구독하세요.\n'
    + `구글이나 네이버에 ${PROFILE.handle}를 검색해도 됩니다.\n`
    + '\n'
    + 'AI 앞에서 기획·디자인·개발이 어떻게 섞이는지,\n'
    + '매번 한 편씩 메일함으로 보내드립니다.',
};

/**
 * 이 장의 팔로우 카드는 명함으로 그린다.
 *
 * 올라가고 나면 그냥 그림이라 눌러도 반응이 없으니 커서와 버튼을 빼고,
 * 대신 어디로 가야 하는지만 한 줄로 적는다. 주소를 그대로 박는 편이
 * 더 세지만 아직 주소가 없어서, 갈 곳만 가리킨다.
 */
export const FOLLOW_CARD: FollowCardOptions = {
  plain: true,
  link: '프로필 링크 → 뉴스레터 구독',
};

export function drawPhoto2(ctx: CanvasRenderingContext2D, o: Photo2Draw) {
  const HEAD = 62;
  const BODY = 32;

  ctx.fillStyle = tintOf(o.accent);
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const top = PAD;
  drawCount(ctx, o.index, o.total, top);
  const badgeH = drawBadge(ctx, o.badge, o.accent, top);

  // 헤드라인
  let y = top + badgeH + 46;
  const runs = parseHeadline(o.headline.replace(/\\n/g, '\n'));
  ctx.font = `${HEAD}px "${PHOTO_HEAD_FONT}"`;
  const headLines = wrapEm(ctx, runs, TEXT_W);
  for (const line of headLines) {
    let x = PAD;
    for (const c of line) {
      ctx.fillStyle = c.em ? o.accent : INK;
      ctx.fillText(c.ch, x, y + HEAD);
      x += ctx.measureText(c.ch).width;
    }
    y += HEAD * 1.3;
  }

  // 보조 설명
  y += 22;
  ctx.font = `${BODY}px "${PHOTO_BODY_FONT}"`;
  ctx.fillStyle = INK_SOFT;
  const bodyLines = o.body ? wrap(ctx, o.body, TEXT_W) : [];
  for (const line of bodyLines) {
    if (!line) { y += BODY * 0.75; continue; } // 문단 사이 숨
    ctx.fillText(line, PAD, y + BODY);
    y += BODY * 1.5;
  }

  // 사진 — 글이 끝난 자리부터 바닥 줄까지 채운다
  const footerY = H - PAD - 10;
  const photoTop = y + 40;
  const photoH = footerY - 54 - photoTop;

  if (o.follow) {
    // 가운데보다 살짝 위. 카드 하나뿐이라 어디에 둬도 여백은 남는다.
    // drawFollowCard 는 textAlign 을 가운데로 바꿔놓고 되돌리지 않아 감싸둔다
    const cardH = followCardHeight(FOLLOW_CARD);
    ctx.save();
    drawFollowCard(ctx, o.image, photoTop + Math.max(0, (photoH - cardH) * 0.45), FOLLOW_CARD);
    ctx.restore();
  } else {
    drawPhoto(ctx, o.image, o.accent, photoTop, Math.max(180, photoH));
  }

  // 바닥 줄
  ctx.textAlign = 'left';
  ctx.font = `26px "${PHOTO_BODY_FONT}"`;
  ctx.fillStyle = INK_FAINT;
  ctx.textBaseline = 'middle';
  ctx.fillText(o.series, PAD, footerY);
  ctx.textBaseline = 'alphabetic';
  drawDots(ctx, o.index, o.total, footerY, o.accent);
}

export const RECAP_BADGE = '이번 편 요약';
/** 여섯 줄이면 빽빽하다. 다섯이 읽기 편하다 */
export const RECAP_MAX_2 = 5;

/** 앞 장들의 헤드라인을 한 줄짜리 목차로 */
export function recapItems2(headlines: string[]): string[] {
  return headlines
    .map((h) => stripEmphasis(h).replace(/\\n|\n/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, RECAP_MAX_2);
}

function ellipsise(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

/**
 * 요약 장 — 팔로우 장 바로 앞에 선다.
 *
 * 들어가는 것은 #1 의 요약 장과 같다 — 이번 편 목차와 다음 편 예고.
 * 다만 #1 의 그림을 그대로 쓰지 않고 이 카드의 틀에 다시 앉혔다.
 * 배지와 점 페이지네이션과 바닥 줄이 본문 장들과 같아야 한 묶음으로 읽힌다.
 * 세로가 1350 이라 칸이 넉넉해서 줄 높이와 글자도 #1 보다 키운다.
 */
export function drawPhoto2Recap(
  ctx: CanvasRenderingContext2D,
  o: {
    recap: string[]; series: string; index: number; total: number; accent: string;
    /** 다음 편 예고 두 줄. 비어 있으면 목차가 그 자리까지 내려온다 */
    nextStory?: string;
  },
) {
  ctx.fillStyle = tintOf(o.accent);
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const top = PAD;
  drawCount(ctx, o.index, o.total, top);
  const badgeH = drawBadge(ctx, RECAP_BADGE, o.accent, top);

  const footerY = H - PAD - 10;
  const listTop = top + badgeH + 64;

  // 예고 높이를 먼저 재고 남는 자리를 목차가 채운다
  const EYE = 30;
  const HEAD = 58;
  const hasStory = (o.nextStory ?? '').trim().length > 0;
  let storyRuns: TextRun[][] = [];
  let storyTop = footerY - 64;
  if (hasStory) {
    storyRuns = parseHeadline(o.nextStory!.replace(/\\n/g, '\n'));
    ctx.font = `${HEAD}px "${PHOTO_HEAD_FONT}"`;
    const lines = wrapEm(ctx, storyRuns, TEXT_W).length;
    storyTop = footerY - 100 - (EYE * 1.35 + 18 + lines * HEAD * 1.3);
  }

  const avail = (hasStory ? storyTop - 56 : footerY - 64) - listTop;
  const rowH = o.recap.length
    ? Math.max(96, Math.min(172, avail / o.recap.length))
    : 0;
  // 줄 높이에 상한이 있어 남는 자리가 생긴다. 아래에 몰리지 않게 나눠 준다
  const slack = Math.max(0, avail - rowH * o.recap.length);
  const rowsTop = listTop + slack * 0.34;

  o.recap.forEach((text, i) => {
    const ry = rowsTop + rowH * i;
    const cy = ry + rowH / 2;
    const r = 25;

    ctx.beginPath();
    ctx.arc(PAD + r, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = o.accent;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `30px "${PHOTO_HEAD_FONT}"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), PAD + r, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    const tx = PAD + r * 2 + 26;
    const size = Math.min(44, rowH * 0.42);
    ctx.font = `${size}px "${PHOTO_HEAD_FONT}"`;
    ctx.fillStyle = INK;
    ctx.fillText(ellipsise(ctx, text, W - PAD - tx), tx, cy + size * 0.36);

    if (i < o.recap.length - 1) {
      ctx.strokeStyle = 'rgba(21,23,26,0.09)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAD, ry + rowH);
      ctx.lineTo(W - PAD, ry + rowH);
      ctx.stroke();
    }
  });

  // 다음 편 예고
  if (hasStory) {
    ctx.font = `${EYE}px "${PHOTO_HEAD_FONT}"`;
    ctx.fillStyle = o.accent;
    ctx.fillText('NEXT STORY', PAD, storyTop + EYE);

    let y = storyTop + EYE * 1.35 + 18;
    ctx.font = `${HEAD}px "${PHOTO_HEAD_FONT}"`;
    for (const line of wrapEm(ctx, storyRuns, TEXT_W)) {
      let x = PAD;
      for (const c of line) {
        ctx.fillStyle = c.em ? o.accent : INK;
        ctx.fillText(c.ch, x, y + HEAD);
        x += ctx.measureText(c.ch).width;
      }
      y += HEAD * 1.3;
    }
  }

  ctx.font = `26px "${PHOTO_BODY_FONT}"`;
  ctx.fillStyle = INK_FAINT;
  ctx.textBaseline = 'middle';
  ctx.fillText(o.series, PAD, footerY);
  ctx.textBaseline = 'alphabetic';
  drawDots(ctx, o.index, o.total, footerY, o.accent);
}

/** 미리보기가 쓰는 한 줄 요약 (배지에 들어갈 글자가 너무 길면 줄인다) */
export function trimBadge(text: string): string {
  const t = text.trim();
  return t.length <= 24 ? t : `${t.slice(0, 23)}…`;
}

export { stripEmphasis };
