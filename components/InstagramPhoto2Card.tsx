'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  InstagramPhoto2Post, Photo2Slide, PLATFORM_META, CARD2_COUNTS,
  IMAGE_ENGINES, ImageEngine,
} from '@/lib/types';
import { waitForPhotoFonts } from '@/lib/fonts';
import {
  CARD_ACCENTS, DEFAULT_ACCENT, readStoredAccent, storeAccent,
} from '@/lib/card-theme';
import { useHydrated } from '@/lib/use-hydrated';
import { track } from '@/lib/analytics';
import { optimiseUploadedImage } from '@/lib/image-upload';
import {
  W, H, drawPhoto2, drawPhoto2Recap, recapItems2, tintOf, trimBadge, FOLLOW_SLIDE,
} from '@/lib/photo2-canvas';
import { PROFILE } from '@/lib/photo-canvas';
import { ClosingSlidesPicker } from '@/components/ClosingSlidesPicker';
import { closingHint } from '@/components/InstagramPhotoCard';

interface Props {
  post: InstagramPhoto2Post;
  onImageChange: (slideIndex: number, newUrl: string) => void;
  onRegenerateImage: (slideIndex: number) => void;
  /** 아직 그림이 없는 장을 한 번에 채운다 */
  onGenerateAll: () => void;
  engine: ImageEngine;
  onEngineChange: (engine: ImageEngine) => void;
  /** 고른 엔진에 쓸 키가 있는지. 없으면 키 설정으로 보낸다 */
  hasKey: boolean;
  onOpenKeys: () => void;
  /** 마무리 두 장은 페이지가 들고 있다 */
  showRecap: boolean;
  showFollow: boolean;
  onToggleRecap: (on: boolean) => void;
  onToggleFollow: (on: boolean) => void;
  isRegenerating: boolean;
  /** 아직 그려지는 중인 장 수 */
  pendingImages?: number;
  imageError: string | null;
  onRegenerate: (cardCount: number) => void;
  regenerating?: boolean;
  regenerateError?: string | null;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** 장마다 강조색이 돌아간다. 고른 색에서 시작해 차례로 넘어간다 */
function accentFor(start: string, index: number): string {
  const at = CARD_ACCENTS.findIndex((a) => a.value === start);
  const base = at < 0 ? 0 : at;
  return CARD_ACCENTS[(base + index) % CARD_ACCENTS.length].value;
}

/** 본문 장 뒤에 붙는 마무리 장. 요약이 먼저고 팔로우가 맨 뒤다 */
export type Photo2Ending = 'recap' | 'follow';

export function photo2Endings(recap: boolean, follow: boolean): Photo2Ending[] {
  return [
    ...(recap ? (['recap'] as const) : []),
    ...(follow ? (['follow'] as const) : []),
  ];
}

async function buildCanvas(
  post: InstagramPhoto2Post,
  index: number,
  accent: string,
  total: number,
  endings: Photo2Ending[],
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const slideAccent = accentFor(accent, index);
  const ending = endings[index - post.slides.length];

  if (ending === 'recap') {
    drawPhoto2Recap(ctx, {
      recap: recapItems2(post.slides.map((s) => s.headline || '')),
      series: post.series || '',
      index,
      total,
      accent: slideAccent,
      nextStory: post.next_story || '',
    });
    return canvas;
  }

  const isFollow = ending === 'follow';
  const slide = post.slides[index];

  drawPhoto2(ctx, {
    badge: trimBadge(isFollow ? FOLLOW_SLIDE.badge : slide.badge || ''),
    headline: isFollow ? FOLLOW_SLIDE.headline : slide.headline || '',
    body: isFollow ? FOLLOW_SLIDE.body : slide.body || '',
    series: post.series || '',
    index,
    total,
    accent: slideAccent,
    image: await loadImage(isFollow ? PROFILE.avatar : slide.image_url),
    follow: isFollow,
  });
  return canvas;
}

function triggerDownload(canvas: HTMLCanvasElement, filename: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
}

/** 미리보기는 저장되는 PNG 를 그대로 축소해 보여준다 */
function Preview({ post, index, accent, total, endings }: {
  post: InstagramPhoto2Post; index: number; accent: string; total: number;
  endings: Photo2Ending[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stale = false;
    (async () => {
      await waitForPhotoFonts();
      const drawn = await buildCanvas(post, index, accent, total, endings);
      if (stale || !ref.current) return;
      const ctx = ref.current.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(drawn, 0, 0);
    })();
    return () => { stale = true; };
  }, [post, index, accent, total, endings]);

  return (
    <canvas ref={ref} width={W} height={H}
      style={{ width: '100%', aspectRatio: `${W} / ${H}`, display: 'block', background: tintOf(accent) }} />
  );
}

export function InstagramPhoto2Card({
  post, onImageChange, onRegenerateImage, onGenerateAll, engine, onEngineChange,
  hasKey, onOpenKeys, isRegenerating, pendingImages = 0, imageError,
  onRegenerate, regenerating = false, regenerateError = null,
  showRecap, showFollow, onToggleRecap, onToggleFollow,
}: Props) {
  const meta = PLATFORM_META.instagramPhoto2;
  const [rawCurrent, setCurrent] = useState(0);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pickedCount, setPickedCount] = useState<number | null>(null);

  const hydrated = useHydrated();
  const [picked, setPicked] = useState<string | null>(null);
  const accent = picked ?? (hydrated ? readStoredAccent() : DEFAULT_ACCENT);

  const endings = useMemo(
    () => photo2Endings(showRecap, showFollow),
    [showRecap, showFollow],
  );
  const total = post.slides.length + endings.length;
  const current = Math.min(rawCurrent, total - 1);
  // 마무리 장에는 바꿔 끼울 그림이 없다
  const isFollowSlide = current >= post.slides.length;
  const slide: Photo2Slide | undefined = post.slides[current];
  const drawn = post.slides.filter((s) => s.image_url).length;

  async function save(i: number) {
    await waitForPhotoFonts();
    triggerDownload(await buildCanvas(post, i, accent, total, endings), `photo2-slide-${i + 1}.png`);
  }

  async function handleDownloadCurrent() {
    track('png_save_photo2');
    setSaving(true);
    try { await save(current); } finally { setSaving(false); }
  }

  async function handleDownloadAll() {
    track('png_save_all_photo2');
    setSaving(true);
    try {
      await waitForPhotoFonts();
      for (let i = 0; i < total; i++) {
        triggerDownload(await buildCanvas(post, i, accent, total, endings), `photo2-slide-${i + 1}.png`);
        await new Promise((r) => setTimeout(r, 350));
      }
    } finally { setSaving(false); }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      onImageChange(current, await optimiseUploadedImage(file));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '이미지를 올리지 못했습니다');
    } finally {
      setUploading(false);
    }
  }

  async function handleCopyCaption() {
    track('copy_caption_photo2');
    try {
      await navigator.clipboard.writeText(post.caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* 권한 없으면 조용히 넘어간다 */ }
  }

  const act =
    'text-[11px] font-bold uppercase tracking-[0.12em] underline underline-offset-4 ' +
    'hover:no-underline disabled:opacity-35 disabled:cursor-not-allowed transition';

  return (
    <article className="pb-5 border-b border-[var(--hair)]">
      <div className="flex items-baseline gap-2.5 mb-3">
        <h3 className="text-[11px] font-extrabold uppercase tracking-[0.2em] shrink-0" style={{ color: meta.color }}>
          {meta.no} · {meta.label}
        </h3>
        <span className="flex-1 h-0.5 opacity-30 min-w-4" style={{ background: meta.color }} />
        <span className="text-[11px] tracking-wider tabular-nums text-[var(--soft)] shrink-0">{total}장</span>
      </div>

      <div className="pl-3.5 border-l-[3px] min-w-0" style={{ borderColor: meta.color }}>
        <div className="max-w-[360px]">
          <Preview post={post} index={current} accent={accent} total={total} endings={endings} />
        </div>

        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="np-label">본문 장수</span>
            <div className="flex border border-[var(--hair)]" role="group" aria-label="카드 장수">
              {CARD2_COUNTS.map((n) => {
                const on = n === (pickedCount ?? post.slides.length);
                return (
                  <button key={n} type="button" aria-pressed={on} disabled={regenerating}
                    onClick={() => setPickedCount(n)}
                    className={`w-8 h-7 text-[12px] tabular-nums border-r border-[var(--hair)] last:border-r-0
                      disabled:opacity-40 transition-colors ${on ? 'text-[var(--card)]' : 'hover:bg-[var(--hair)]/50'}`}
                    style={on ? { background: meta.color } : undefined}>
                    {n}
                  </button>
                );
              })}
            </div>
            <button type="button" disabled={regenerating} className={act}
              onClick={() => onRegenerate(pickedCount ?? post.slides.length)}>
              {regenerating ? '만드는 중…' : '다시 생성'}
            </button>
            <span className="text-[11px] text-[var(--soft)]">글만 다시 씁니다. 그림은 그대로 비워집니다</span>
          </div>
          <div className="mt-2.5">
            <ClosingSlidesPicker
              recap={showRecap} follow={showFollow}
              onRecap={onToggleRecap} onFollow={onToggleFollow}
              hint={closingHint(showRecap, showFollow)}
            />
          </div>
          {regenerateError && <p className="mt-2 text-xs text-[#8a2a12] break-words">⚠ {regenerateError}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 mt-3">
          <button type="button" onClick={() => setCurrent(Math.max(0, current - 1))}
            disabled={current === 0} className={act}>← 이전</button>
          <span className="text-[11px] tabular-nums text-[var(--soft)]">{current + 1} / {total}</span>
          <button type="button" onClick={() => setCurrent(Math.min(total - 1, current + 1))}
            disabled={current === total - 1} className={act}>다음 →</button>

          <div className="flex items-center gap-2 ml-auto" role="group" aria-label="시작 색">
            <span className="np-label">시작 색</span>
            {CARD_ACCENTS.map((a) => {
              const on = accent === a.value;
              return (
                <button key={a.key} type="button" title={a.label} aria-label={a.label} aria-pressed={on}
                  onClick={() => { setPicked(a.value); storeAccent(a.value); }}
                  className={`w-5 h-5 rounded-full transition-transform ${on ? 'scale-110' : 'hover:scale-105'}`}
                  style={{ background: a.value, boxShadow: on ? `0 0 0 2px var(--paper), 0 0 0 4px ${a.value}` : 'none' }} />
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-3">
          <span className="np-label">그림 엔진</span>
          <div className="flex border border-[var(--hair)]" role="group" aria-label="그림 엔진">
            {IMAGE_ENGINES.map((e) => {
              const on = e.key === engine;
              return (
                <button key={e.key} type="button" aria-pressed={on}
                  disabled={isRegenerating || pendingImages > 0}
                  onClick={() => onEngineChange(e.key)}
                  className={`px-3 h-7 text-[11px] font-bold uppercase tracking-[0.1em]
                    border-r border-[var(--hair)] last:border-r-0 disabled:opacity-40 transition-colors
                    ${on ? 'text-[var(--card)]' : 'hover:bg-[var(--hair)]/50'}`}
                  style={on ? { background: meta.color } : undefined}>
                  {e.label}
                </button>
              );
            })}
          </div>
          {hasKey ? (
            <span className="text-[11px] text-[var(--soft)]">
              {IMAGE_ENGINES.find((e) => e.key === engine)?.label} 키 연결됨
            </span>
          ) : (
            <span className="flex items-center gap-2 text-[11px] text-[#8a2a12]">
              키가 없습니다
              <button type="button" onClick={onOpenKeys}
                className="font-bold underline underline-offset-2 hover:no-underline">
                키 등록하기 →
              </button>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3">
          <span className="np-label">그림 {drawn} / {total}</span>
          <button type="button" onClick={onGenerateAll}
            disabled={isRegenerating || uploading || pendingImages > 0 || drawn === total || !hasKey}
            className={act}>
            {drawn === 0 ? '그림 전부 만들기' : '빈 장 채우기'}
          </button>
          <button type="button" onClick={() => onRegenerateImage(current)}
            disabled={isRegenerating || uploading || pendingImages > 0 || isFollowSlide || !hasKey}
            className={act}>
            {slide?.image_url ? '이 장 다시 그리기' : '이 장만 만들기'}
          </button>
          <label className={`${act} cursor-pointer`}>
            {uploading ? '올리는 중…' : '직접 올리기'}
            <input type="file" accept="image/*" className="sr-only"
              disabled={isRegenerating || uploading || isFollowSlide} onChange={handleUpload} />
          </label>
          {isRegenerating && <span className="text-[11px] text-[var(--soft)]">그리는 중…</span>}
          {pendingImages > 0 && (
            <span className="text-[11px] text-[var(--soft)]">
              그림 만드는 중 · {pendingImages}장 남음 (한 장에 30초쯤 걸립니다)
            </span>
          )}
          {drawn === 0 && !isRegenerating && !uploading && pendingImages === 0 && (
            <span className="text-[11px] text-[var(--soft)]">
              {hasKey
                ? '글을 먼저 보고 마음에 들 때 그리세요. 한 장에 30초쯤, 비용이 듭니다'
                : '위에서 키를 먼저 등록해주세요'}
            </span>
          )}
        </div>
        {uploadError && <p className="mt-2 text-xs text-[#8a2a12] break-words">⚠ {uploadError}</p>}
        {imageError && <p className="mt-2 text-xs text-[#8a2a12] break-words">⚠ {imageError}</p>}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3.5 pt-2.5 border-t border-[var(--hair)]">
          <button type="button" onClick={handleDownloadCurrent} disabled={saving}
            className="border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--card)] px-4 py-2 text-[11px] font-bold uppercase tracking-[0.18em] hover:bg-transparent hover:text-[var(--ink)] active:scale-[0.98] disabled:opacity-40 transition-all min-w-[96px]">
            {saving ? '저장 중…' : 'PNG 저장'}
          </button>
          <button type="button" onClick={handleDownloadAll} disabled={saving} className={act}>전체 저장</button>
          <button type="button" onClick={handleCopyCaption} className={act}>
            {copied ? '✓ 캡션 복사됨' : '캡션 복사'}
          </button>
        </div>

        <p className="mt-3.5 text-sm leading-[1.8] whitespace-pre-wrap break-words text-[var(--soft)]">
          {post.caption}
        </p>
      </div>
    </article>
  );
}
