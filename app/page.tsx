'use client';

import { useState, useEffect, useRef, useTransition } from 'react';
import { ApiKeyInput } from '@/components/ApiKeyInput';
import { SummaryCard } from '@/components/SummaryCard';
import { SummarySkeleton } from '@/components/SummarySkeleton';
import { InstagramCard } from '@/components/InstagramCard';
import { InstagramPhotoCard } from '@/components/InstagramPhotoCard';
import { InstagramPhoto2Card } from '@/components/InstagramPhoto2Card';
import { summarizeUrl, regenerateSummary, regenerateInstagramPost, regeneratePhoto2Post } from '@/app/actions/summarize';
import { regenerateSlideImage, regenerateDeckImage, checkImageModels } from '@/app/actions/image-sources';
import { KeyField } from '@/components/KeyField';
import { track, tag } from '@/lib/analytics';
import { CardCountPicker } from '@/components/CardCountPicker';
import { ClosingSlidesPicker } from '@/components/ClosingSlidesPicker';
import {
  LS_RECAP_PHOTO1, LS_RECAP_PHOTO2, LS_FOLLOW_PHOTO1, LS_FOLLOW_PHOTO2,
  readFollowPref, storeFollowPref,
} from '@/lib/card-theme';
import { useHydrated } from '@/lib/use-hydrated';

/** 사진 카드 두 벌의 마무리 장 네 개 */
type ClosingKey = 'recap1' | 'follow1' | 'recap2' | 'follow2';
const CLOSING_KEYS: Record<ClosingKey, string> = {
  recap1: LS_RECAP_PHOTO1,
  follow1: LS_FOLLOW_PHOTO1,
  recap2: LS_RECAP_PHOTO2,
  follow2: LS_FOLLOW_PHOTO2,
};
import {
  Provider,
  Platform,
  TextPlatform,
  PlatformSummaries,
  InstagramPost,
  InstagramPhotoPost,
  InstagramPhoto2Post,
  SourceDoc,
  RegenerateMode,
  ALL_PLATFORMS,
  PLATFORM_META,
  PROVIDERS,
  TEXT_PLATFORMS,
  DEFAULT_CARD_COUNT,
  DEFAULT_CARD2_COUNT,
  CARD2_COUNTS,
  ImageEngine,
  DEFAULT_IMAGE_ENGINE,
} from '@/lib/types';

/**
 * 격자 끝을 막는 빈 칸의 표시 규칙.
 * 플랫폼이 늘 때마다 손으로 고치다 한 번 어긋나서 계산으로 바꿨다.
 */
const GRID_FILLERS: string[] = (() => {
  const n = ALL_PLATFORMS.length;
  const mobile = (2 - (n % 2)) % 2;
  const desktop = (3 - (n % 3)) % 3;
  return Array.from({ length: Math.max(mobile, desktop) }, (_, i) => {
    if (i < mobile && i < desktop) return 'block';
    return i < desktop ? 'hidden sm:block' : 'block sm:hidden';
  });
})();

/** 주소를 보내지 않고 "유튜브였다"만 남기기 위한 판별 */
function youtubeVideoIdSafe(u: string): boolean {
  return /(?:youtube\.com|youtu\.be)/i.test(u);
}

const LS_PROVIDER = 'ss_provider';
const LS_API_KEY = 'ss_api_key';
const LS_HISTORY = 'ss_history';
const LS_UNSPLASH_KEY = 'ss_unsplash_key';
const LS_OPENAI_IMAGE_KEY = 'ss_openai_image_key';
const LS_YOUTUBE_KEY = 'ss_youtube_key';
const LS_GOOGLE_IMAGE_KEY = 'ss_google_image_key';
const LS_IMAGE_ENGINE = 'ss_image_engine';


/** 요청은 끝났는데 결과가 없는 플랫폼. 조용히 사라지지 않고 왜 비었는지 알린다 */
function FailedCard({ platform, reason }: { platform: Platform; reason?: string | null }) {
  const meta = PLATFORM_META[platform];
  return (
    <div className="pb-5 border-b border-[var(--hair)]">
      <div className="flex items-baseline gap-2.5 mb-3">
        <span className="text-[11px] font-extrabold uppercase tracking-[0.2em] shrink-0" style={{ color: meta.color }}>
          {meta.no} · {meta.label}
        </span>
        <span className="flex-1 h-0.5 opacity-30 min-w-4" style={{ background: meta.color }} />
      </div>
      <div className="pl-3.5 border-l-[3px]" style={{ borderColor: meta.color }}>
        <p className="text-[15px] text-[var(--soft)]">
          이 플랫폼은 만들지 못했습니다. 다시 생성해보세요.
        </p>
        {/* 왜 실패했는지 알 수 있으면 적어준다. 그냥 사라지면 손쓸 데가 없다 */}
        {reason && <p className="mt-1.5 text-xs text-[#8a2a12] break-words">⚠ {reason}</p>}
      </div>
    </div>
  );
}

export default function Home() {
  const [provider, setProvider] = useState<Provider>('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [url, setUrl] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<Platform>>(new Set());
  const [toast, setToast] = useState(false);
  const [summaries, setSummaries] = useState<Partial<PlatformSummaries> | null>(null);
  const [instagramPost, setInstagramPost] = useState<InstagramPost | null>(null);
  const [instagramPhotoPost, setInstagramPhotoPost] = useState<InstagramPhotoPost | null>(null);
  const [unsplashKey, setUnsplashKey] = useState('');
  const [openaiImageKey, setOpenaiImageKey] = useState('');
  const [imageModelMsg, setImageModelMsg] = useState<string | null>(null);
  const [youtubeKey, setYoutubeKey] = useState('');
  const [googleImageKey, setGoogleImageKey] = useState('');
  const urlRef = useRef<HTMLInputElement>(null);
  const [cardCount, setCardCount] = useState(DEFAULT_CARD_COUNT);
  const [card2Count, setCard2Count] = useState(DEFAULT_CARD2_COUNT);
  // 마무리 두 장. 둘 다 기본은 넣는 쪽이고, 고른 값은 다음 방문에도 남는다.
  // 서버는 localStorage 를 모르니 붙기 전에는 기본값으로 그린다
  const hydrated = useHydrated();
  const [pickedClosing, setPickedClosing] = useState<Partial<Record<ClosingKey, boolean>>>({});

  function closingOn(field: ClosingKey): boolean {
    return pickedClosing[field] ?? (hydrated ? readFollowPref(CLOSING_KEYS[field]) : true);
  }

  function setClosingPref(field: ClosingKey, on: boolean) {
    setPickedClosing((c) => ({ ...c, [field]: on }));
    storeFollowPref(CLOSING_KEYS[field], on);
  }

  const closing = {
    recap1: closingOn('recap1'),
    follow1: closingOn('follow1'),
    recap2: closingOn('recap2'),
    follow2: closingOn('follow2'),
  };
  const [photo2Post, setPhoto2Post] = useState<InstagramPhoto2Post | null>(null);
  const [photo2Busy, setPhoto2Busy] = useState(false);
  const [photo2Error, setPhoto2Error] = useState<string | null>(null);
  const [photo2ImageBusy, setPhoto2ImageBusy] = useState(false);
  const [photo2Pending, setPhoto2Pending] = useState(0);
  const [imageEngine, setImageEngine] = useState<ImageEngine>(DEFAULT_IMAGE_ENGINE);
  const [keysOpen, setKeysOpen] = useState(false);
  const keyPanelRef = useRef<HTMLDivElement>(null);
  const [photo2ImageError, setPhoto2ImageError] = useState<string | null>(null);
  const [deckBusy, setDeckBusy] = useState<'instagram' | 'instagramPhoto' | null>(null);
  const [deckError, setDeckError] = useState<Partial<Record<'instagram' | 'instagramPhoto', string>>>({});
  const [submittedPlatforms, setSubmittedPlatforms] = useState<Set<Platform>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [isPending, startTransition] = useTransition();
  const resultsRef = useRef<HTMLDivElement>(null);
  const [isRegeneratingImage, setIsRegeneratingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  // 카드 단위 재생성 상태
  const [source, setSource] = useState<SourceDoc | null>(null);
  const [sourceUrl, setSourceUrl] = useState('');
  const [previous, setPrevious] = useState<Partial<PlatformSummaries>>({});
  const [busyPlatform, setBusyPlatform] = useState<TextPlatform | null>(null);
  const [cardError, setCardError] = useState<Partial<Record<TextPlatform, string>>>({});

  useEffect(() => {
    if (isPending && resultsRef.current) {
      resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [isPending]);

  // localStorage 는 서버에 없으므로 복원은 마운트 이후여야 한다. 초기값으로
  // 당겨오면 서버/클라이언트 첫 렌더가 갈려 하이드레이션 불일치가 생긴다.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const read = (k: string) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null; // 프라이빗 모드 등에서 접근이 막힐 수 있다
      }
    };
    const savedProvider = read(LS_PROVIDER) as Provider | null;
    const savedKey = read(LS_API_KEY);
    const savedHistory = read(LS_HISTORY);
    const savedUnsplashKey = read(LS_UNSPLASH_KEY);
    const savedOpenaiImageKey = read(LS_OPENAI_IMAGE_KEY);
    const savedYoutubeKey = read(LS_YOUTUBE_KEY);
    const savedGoogleImageKey = read(LS_GOOGLE_IMAGE_KEY);
    const savedEngine = read(LS_IMAGE_ENGINE) as ImageEngine | null;

    if (savedProvider) setProvider(savedProvider);
    if (savedKey) setApiKey(savedKey);
    if (savedHistory) {
      try {
        const parsed = JSON.parse(savedHistory);
        if (Array.isArray(parsed)) setHistory(parsed);
      } catch {
        /* 깨진 기록은 버린다 */
      }
    }
    if (savedUnsplashKey) setUnsplashKey(savedUnsplashKey);
    if (savedOpenaiImageKey) setOpenaiImageKey(savedOpenaiImageKey);
    if (savedYoutubeKey) setYoutubeKey(savedYoutubeKey);
    if (savedGoogleImageKey) setGoogleImageKey(savedGoogleImageKey);
    if (savedEngine === 'openai' || savedEngine === 'gemini') setImageEngine(savedEngine);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  function handleProviderChange(p: Provider) {
    setProvider(p);
    localStorage.setItem(LS_PROVIDER, p);
  }

  function handleApiKeyChange(key: string) {
    setApiKey(key);
    localStorage.setItem(LS_API_KEY, key);
  }

  function handleUnsplashKeyChange(key: string) {
    setUnsplashKey(key);
    localStorage.setItem(LS_UNSPLASH_KEY, key);
  }

  /** 이 키로 어떤 이미지 모델을 쓸 수 있는지 미리 알려준다 */
  async function checkImageKey() {
    const key = provider === 'openai' ? apiKey : openaiImageKey;
    if (!key) {
      setImageModelMsg('OpenAI 키를 먼저 넣어주세요');
      return;
    }
    setImageModelMsg('확인 중…');
    try {
      setImageModelMsg((await checkImageModels(key)).message);
    } catch {
      setImageModelMsg('확인하지 못했습니다');
    }
  }

  function handleOpenaiImageKeyChange(key: string) {
    setOpenaiImageKey(key);
    localStorage.setItem(LS_OPENAI_IMAGE_KEY, key);
  }

  function handleGoogleImageKeyChange(key: string) {
    setGoogleImageKey(key);
    localStorage.setItem(LS_GOOGLE_IMAGE_KEY, key);
  }

  function handleImageEngineChange(engine: ImageEngine) {
    setImageEngine(engine);
    localStorage.setItem(LS_IMAGE_ENGINE, engine);
  }

  /** 결과 카드에서 "키 등록하기"를 눌렀을 때. 열어주고 그 자리로 데려간다 */
  function openKeyPanel() {
    track('open_key_panel');
    setKeysOpen(true);
    requestAnimationFrame(() => {
      keyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  /** 지금 고른 엔진으로 그림을 만들 때 쓸 키 */
  function imageKeyFor(engine: ImageEngine): string {
    if (engine === 'gemini') return provider === 'google' ? apiKey : googleImageKey;
    return provider === 'openai' ? apiKey : openaiImageKey;
  }

  function handleYoutubeKeyChange(key: string) {
    setYoutubeKey(key);
    localStorage.setItem(LS_YOUTUBE_KEY, key);
  }

  function togglePlatform(platform: Platform) {
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(platform)) {
        next.delete(platform);
      } else {
        next.add(platform);
      }
      return next;
    });
  }

  function handleSlideImageChange(slideIndex: number, newUrl: string, bgColor?: string) {
    if (!instagramPhotoPost) return;
    const updated = { ...instagramPhotoPost, slides: instagramPhotoPost.slides.map((s, i) =>
      i === slideIndex ? { ...s, image_url: newUrl, ...(bgColor ? { background_color: bgColor } : {}) } : s
    )};
    setInstagramPhotoPost(updated);
  }

  async function handleRegenerateImage(slideIndex: number, imageSource: 'unsplash' | 'gpt') {
    if (!instagramPhotoPost) return;
    const slide = instagramPhotoPost.slides[slideIndex];
    if (!slide) return;

    setIsRegeneratingImage(true);
    setImageError(null);
    try {
      const effectiveOpenaiKey = provider === 'openai' ? apiKey : openaiImageKey;
      track(`photo_swap_${imageSource}`);
      const result = await regenerateSlideImage(
        imageSource, slide.headline, slide.keyword,
        unsplashKey || undefined,
        effectiveOpenaiKey || undefined,
        // Unsplash 중복만 걸러내면 되므로 http 주소만 보낸다.
        // AI 생성·직접 올린 사진은 data URI 라 그대로 실어 보내면
        // 서버 액션 본문 1MB 제한에 걸려 요청 자체가 죽는다
        instagramPhotoPost.slides
          .map((x) => x.image_url)
          .filter((u) => u.startsWith('http')),
      );
      if (result.url) {
        handleSlideImageChange(slideIndex, result.url);
      } else {
        setImageError(result.error || '이미지를 가져오지 못했습니다');
      }
    } catch {
      setImageError('이미지 생성 중 오류가 발생했습니다');
    } finally {
      setIsRegeneratingImage(false);
    }
  }

  /** 사진 카드 #2 를 고른 장수로 다시 만든다. 장마다 그림도 새로 그린다 */
  async function handlePhoto2Regenerate(count: number) {
    if (!source || !apiKey || photo2Busy) return;
    setPhoto2Busy(true);
    setPhoto2Error(null);
    try {
      const r = await regeneratePhoto2Post(source, count, provider, apiKey);
      if (r.error) { setPhoto2Error(r.error); return; }
      // 글만 새로 만든다. 그림은 글이 맘에 든 뒤에 누르면 된다
      track('deck_regenerate_photo2');
      if (r.post) setPhoto2Post(r.post);
    } catch {
      setPhoto2Error('다시 만드는 중 오류가 발생했습니다');
    } finally {
      setPhoto2Busy(false);
    }
  }

  /**
   * 그림을 한 번에 다 만든다. 자동으로 돌리지 않는 이유는 돈 때문이다 —
   * 글이 맘에 안 들어 버릴 묶음에도 장당 비용이 나간다.
   * 장마다 따로 요청해서 한 장이 실패해도 나머지는 채워지고,
   * 한 장이 수십 초라 동시에 보낸다.
   */
  async function fillPhoto2Images() {
    const post = photo2Post;
    if (!post || photo2Pending > 0) return;
    const key = imageKeyFor(imageEngine);
    if (!key) {
      setPhoto2ImageError(
        imageEngine === 'gemini'
          ? 'Google API 키가 없어 그림을 만들지 못했습니다'
          : 'OpenAI 키가 없어 그림을 만들지 못했습니다',
      );
      return;
    }
    tag('image_engine', imageEngine);
    track('images_generate_all');
    setPhoto2Pending(post.slides.length);
    setPhoto2ImageError(null);
    let failure: string | null = null;

    await Promise.all(post.slides.map(async (slide, i) => {
      try {
        const r = await regenerateDeckImage(slide.image_prompt || '', imageEngine, key);
        if (r.url) handlePhoto2ImageChange(i, r.url);
        else failure = failure ?? (r.error || '그림을 만들지 못했습니다');
      } catch {
        failure = failure ?? '그림을 만드는 중 오류가 발생했습니다';
      } finally {
        setPhoto2Pending((n) => Math.max(0, n - 1));
      }
    }));

    if (failure) setPhoto2ImageError(failure);
  }

  function handlePhoto2ImageChange(slideIndex: number, newUrl: string) {
    setPhoto2Post((prev) => (prev ? {
      ...prev,
      slides: prev.slides.map((s, i) => (i === slideIndex ? { ...s, image_url: newUrl } : s)),
    } : prev));
  }

  /** 사진 카드 #2 의 한 장만 다시 그린다 */
  async function handlePhoto2Image(slideIndex: number) {
    if (!photo2Post) return;
    const slide = photo2Post.slides[slideIndex];
    if (!slide) return;
    tag('image_engine', imageEngine);
    track('image_generate_one');
    setPhoto2ImageBusy(true);
    setPhoto2ImageError(null);
    try {
      const r = await regenerateDeckImage(
        slide.image_prompt || '', imageEngine, imageKeyFor(imageEngine) || undefined,
      );
      if (r.url) handlePhoto2ImageChange(slideIndex, r.url);
      else setPhoto2ImageError(r.error || '그림을 만들지 못했습니다');
    } catch {
      setPhoto2ImageError('그림을 만드는 중 오류가 발생했습니다');
    } finally {
      setPhoto2ImageBusy(false);
    }
  }

  /** 카드 묶음을 고른 장수로 다시 만든다 */
  async function handleDeckRegenerate(
    kind: 'instagram' | 'instagramPhoto',
    cardCount: number,
  ) {
    if (!source || !apiKey || deckBusy) return;
    setDeckBusy(kind);
    setDeckError((prev) => ({ ...prev, [kind]: undefined }));
    try {
      const result = await regenerateInstagramPost(
        kind, source, cardCount, provider, apiKey,
        unsplashKey || undefined,
        provider === 'openai' ? apiKey : openaiImageKey || undefined,
      );
      if (result.error) {
        setDeckError((prev) => ({ ...prev, [kind]: result.error }));
        return;
      }
      track(`deck_regenerate_${kind}`);
      if (kind === 'instagram' && result.post) setInstagramPost(result.post);
      if (kind === 'instagramPhoto' && result.photoPost) setInstagramPhotoPost(result.photoPost);
    } catch {
      setDeckError((prev) => ({ ...prev, [kind]: '다시 만드는 중 오류가 발생했습니다' }));
    } finally {
      setDeckBusy(null);
    }
  }

  /** 카드 하나만 다시 만든다. 원문은 첫 생성 때 받아둔 걸 재사용한다 */
  async function handleCardRegenerate(platform: TextPlatform, mode: RegenerateMode) {
    if (!source || !apiKey || busyPlatform) return;
    const current = summaries?.[platform];
    if (!current) return;

    setBusyPlatform(platform);
    setCardError((prev) => ({ ...prev, [platform]: undefined }));
    try {
      track(`regenerate_${mode === 'regenerate' || mode === 'shorter' ? mode : 'tone'}`);
      const result = await regenerateSummary(platform, mode, source, sourceUrl, provider, apiKey);
      if (result.error || !result.text) {
        setCardError((prev) => ({ ...prev, [platform]: result.error || '다시 만들지 못했습니다' }));
        return;
      }
      setPrevious((prev) => ({ ...prev, [platform]: current }));
      setSummaries((prev) => ({ ...prev, [platform]: result.text }));
    } catch {
      setCardError((prev) => ({ ...prev, [platform]: '다시 만드는 중 오류가 발생했습니다' }));
    } finally {
      setBusyPlatform(null);
    }
  }

  function handleCardUndo(platform: TextPlatform) {
    const prevText = previous[platform];
    if (!prevText) return;
    setSummaries((prev) => ({ ...prev, [platform]: prevText }));
    setPrevious((prev) => ({ ...prev, [platform]: undefined }));
    setCardError((prev) => ({ ...prev, [platform]: undefined }));
  }

  function showToast() {
    setToast(true);
    setTimeout(() => setToast(false), 2500);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey || !url || selectedPlatforms.size === 0) return;

    setError(null);
    setSummaries(null);
    setInstagramPost(null);
    setInstagramPhotoPost(null);
    setPrevious({});
    setCardError({});
    setSource(null);

    const platformsSnapshot = new Set(selectedPlatforms);
    setSubmittedPlatforms(platformsSnapshot);

    // 고른 플랫폼과 장수만 남긴다. 주소는 보내지 않는다
    tag('platforms', Array.from(platformsSnapshot));
    tag('platform_count', String(platformsSnapshot.size));
    if (platformsSnapshot.has('instagram') || platformsSnapshot.has('instagramPhoto')) {
      tag('card_count', String(cardCount));
    }
    if (platformsSnapshot.has('instagramPhoto2')) tag('card2_count', String(card2Count));
    if (youtubeVideoIdSafe(url)) tag('source', 'youtube');
    track('summarize');
    const submittedUrl = url;

    startTransition(async () => {
      try {
        const result = await summarizeUrl(
          submittedUrl, provider, apiKey, Array.from(platformsSnapshot),
          unsplashKey || undefined,
          provider === 'openai' ? apiKey : openaiImageKey || undefined,
          youtubeKey || undefined,
          cardCount,
          card2Count,
        );

        if ('error' in result && result.error) {
          setError(result.error);
          track('summarize_failed');
          return;
        }

        setSummaries(result.summaries ?? null);
        setInstagramPost(result.instagramPost ?? null);
        setInstagramPhotoPost(result.instagramPhotoPost ?? null);
        setPhoto2Post(result.instagramPhoto2Post ?? null);
        setPhoto2Error(result.photo2Error ?? null);
        setSource(result.source ?? null);
        setSourceUrl(submittedUrl);

        track('summarize_done');

        const next = [submittedUrl, ...history.filter((h) => h !== submittedUrl)].slice(0, 10);
        setHistory(next);
        localStorage.setItem(LS_HISTORY, JSON.stringify(next));
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : '요약 생성 중 오류가 발생했습니다. 다시 시도해주세요.'
        );
      }
    });
  }

  const canSubmit = !!apiKey && !!url && !isPending && selectedPlatforms.size > 0;
  const hasResults = (summaries && Object.keys(summaries).length > 0)
    || instagramPost || instagramPhotoPost || photo2Post;
  const resultCount = submittedPlatforms.size;

  return (
    <main className="max-w-[700px] mx-auto px-4 pt-6 pb-20">

      {/* 제호 */}
      <header className="border-t-[5px] border-b border-[var(--ink)] pt-4 pb-2.5 text-center">
        <h1 className="text-[34px] sm:text-[46px] font-black tracking-[-0.5px] leading-[0.95]">
          SOCIAL SUMMARY
        </h1>
        <p className="np-label mt-3">URL을 입력하면 SNS 요약문을 자동으로 생성합니다</p>
      </header>

      <div ref={keyPanelRef} className="scroll-mt-4">
        <ApiKeyInput
          provider={provider}
          apiKey={apiKey}
          onProviderChange={handleProviderChange}
          onApiKeyChange={handleApiKeyChange}
          open={keysOpen}
          onOpenChange={setKeysOpen}
          youtubeKey={youtubeKey}
          onYoutubeKeyChange={handleYoutubeKeyChange}
        />
      </div>

      {/* 입력 */}
      <form onSubmit={handleSubmit} className="mt-5">
        <label htmlFor="article-url" className="np-label block border-b-2 border-[var(--ink)] pb-1.5 mb-3">
          요약할 글 주소
        </label>
        {/* 긴 주소를 지우려면 전체 선택부터 해야 했다. 값이 있을 때만 지우기 단추를 둔다 */}
        <div className="relative border-b-2 border-[var(--ink)] focus-within:border-b-[3px]">
          <input
            ref={urlRef}
            id="article-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/article"
            required
            className="w-full border-0 bg-transparent pt-2 pb-3 pl-0.5 pr-11 text-lg sm:text-[21px] tracking-[-0.2px] placeholder:text-[var(--faint)] focus:outline-none"
          />
          {url && (
            <button
              type="button"
              onClick={() => { setUrl(''); urlRef.current?.focus(); }}
              aria-label="주소 지우기"
              className="absolute right-0 bottom-3 w-8 h-8 flex items-center justify-center rounded-full text-[var(--soft)] hover:text-[var(--ink)] hover:bg-[var(--hair)]/60 transition-colors"
            >
              <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden>
                <path d="M2 2 L13 13 M13 2 L2 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>

        {history.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
            {history.slice(0, 4).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setUrl(h)}
                className="text-[11px] text-[var(--soft)] underline underline-offset-2 hover:text-[var(--ink)] truncate max-w-[210px]"
              >
                {h}
              </button>
            ))}
          </div>
        )}

        {/* 플랫폼 = 지면 섹션 */}
        <div className="flex items-baseline justify-between border-b-2 border-[var(--ink)] pb-1.5 mt-6 mb-2.5">
          <span className="np-label">생성할 플랫폼</span>
          <button
            type="button"
            onClick={() =>
              setSelectedPlatforms(
                selectedPlatforms.size === ALL_PLATFORMS.length
                  ? new Set<Platform>()
                  : new Set(ALL_PLATFORMS)
              )
            }
            className="np-label underline underline-offset-[3px] hover:text-[var(--ink)]"
          >
            {selectedPlatforms.size === ALL_PLATFORMS.length ? '전체 해제' : '전체 선택'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 border-t border-l border-[var(--hair)]">
          {ALL_PLATFORMS.map((platform) => {
            const meta = PLATFORM_META[platform];
            const isSelected = selectedPlatforms.has(platform);
            return (
              <button
                key={platform}
                type="button"
                onClick={() => togglePlatform(platform)}
                aria-pressed={isSelected}
                className={`relative text-left px-3 py-3 border-r border-b border-[var(--hair)] transition-colors ${
                  isSelected ? 'bg-[var(--card)]' : 'hover:bg-[var(--card)]/60'
                }`}
              >
                <span
                  className="block text-[10px] tracking-[0.2em] mb-1.5"
                  style={{ color: isSelected ? meta.color : 'var(--faint)' }}
                >
                  {meta.no}
                </span>
                <span
                  className="block text-sm font-bold truncate"
                  style={{ color: isSelected ? meta.color : 'var(--ink)' }}
                >
                  {meta.label}
                </span>
                <span
                  className="block h-[3px] mt-1.5 transition-all"
                  style={{
                    background: isSelected ? meta.color : '#d5cab3',
                    width: isSelected ? '100%' : '24px',
                  }}
                />
                {isSelected && (
                  <span className="absolute top-2 right-2.5 text-xs font-black" style={{ color: meta.color }}>
                    ✓
                  </span>
                )}
              </button>
            );
          })}
          {/* 마지막 줄 끝을 막는 빈 칸. 열 수가 2열과 3열로 달라 각각 몇 칸이
              남는지 계산해 두고, 필요한 쪽에서만 보이게 한다 */}
          {GRID_FILLERS.map((cls, i) => (
            <span key={i} aria-hidden className={`${cls} border-r border-b border-[var(--hair)]`} />
          ))}
        </div>

        {/* Instagram w/photo 추가 키 */}
        {selectedPlatforms.has('instagramPhoto') && (
          <div className="mt-4 p-4 border border-dashed border-[var(--hair)] space-y-3 bg-[var(--card)]">
            <p className="np-label">사진 카드 추가 설정</p>

            <KeyField
              label="Unsplash Access Key"
              value={unsplashKey}
              onChange={handleUnsplashKeyChange}
              hint="사진을 검색해 옵니다. 없으면 사진 없이 만들어집니다"
            />

            {provider !== 'openai' && (
              <KeyField
                label="OpenAI API Key"
                value={openaiImageKey}
                onChange={handleOpenaiImageKeyChange}
                hint={`AI 이미지 생성과 영문 검색어에 씁니다. ${PROVIDERS[provider].label} 키로는 이미지를 만들 수 없습니다`}
              />
            )}

            {provider !== 'google' && (
              <KeyField
                label="Google API Key"
                value={googleImageKey}
                onChange={handleGoogleImageKeyChange}
                hint="사진 카드 #2 의 그림 엔진을 Gemini 로 쓸 때만 필요합니다. aistudio.google.com 에서 무료로 발급됩니다"
              />
            )}
            {provider === 'openai' && (
              <p className="text-[11px] text-[var(--soft)]">
                이미지에는 위에 넣은 OpenAI 키를 함께 씁니다
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
              <button
                type="button"
                onClick={checkImageKey}
                className="text-[11px] font-bold uppercase tracking-[0.12em] underline underline-offset-4 hover:no-underline"
              >
                이미지 모델 확인
              </button>
              {imageModelMsg && (
                <span className="text-[11px] text-[var(--soft)] break-words min-w-0">
                  {imageModelMsg}
                </span>
              )}
            </div>
          </div>
        )}

        {/* 만들기 전에 정한다. 원문 길이를 보고 몇 장이 맞을지 판단하는 편이 낫다 */}
        {(selectedPlatforms.has('instagram') || selectedPlatforms.has('instagramPhoto')) && (
          <div className="mt-4">
            <CardCountPicker
              label="카드 장수"
              value={cardCount}
              onChange={setCardCount}
              color={PLATFORM_META.instagram.color}
            />
            <p className="mt-1.5 text-[11px] text-[var(--soft)]">
              인스타그램 카드는 마무리 장까지 포함한 수, 사진 카드 #1 은 본문 장수입니다.
              만든 뒤에도 카드에서 다시 고를 수 있습니다
            </p>
          </div>
        )}

        {selectedPlatforms.has('instagramPhoto') && (
          <div className="mt-3">
            <ClosingSlidesPicker
              recap={closing.recap1}
              follow={closing.follow1}
              onRecap={(on) => setClosingPref('recap1', on)}
              onFollow={(on) => setClosingPref('follow1', on)}
              hint="· 사진 카드 #1 본문 뒤에 붙습니다"
            />
          </div>
        )}

        {selectedPlatforms.has('instagramPhoto2') && (
          <div className="mt-4">
            <CardCountPicker
              label="사진 카드 #2 장수"
              value={card2Count}
              onChange={setCard2Count}
              counts={CARD2_COUNTS}
              color={PLATFORM_META.instagramPhoto2.color}
            />
            <p className="mt-1.5 text-[11px] text-[var(--soft)]">
              장마다 그림을 새로 만듭니다. 장수가 늘면 그만큼 오래 걸리고 비용도 듭니다
            </p>
            <div className="mt-2.5">
              <ClosingSlidesPicker
                recap={closing.recap2}
                follow={closing.follow2}
                onRecap={(on) => setClosingPref('recap2', on)}
                onFollow={(on) => setClosingPref('follow2', on)}
                hint="· 위 장수 밖에서 뒤에 붙습니다"
              />
            </div>
          </div>
        )}

        <button
          type={canSubmit ? 'submit' : 'button'}
          onClick={!canSubmit ? showToast : undefined}
          disabled={isPending}
          className="w-full mt-5 border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--card)] py-3.5 text-[13px] font-bold uppercase tracking-[0.2em] hover:bg-transparent hover:text-[var(--ink)] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
        >
          {isPending ? '만드는 중…' : '요약 생성하기'}
        </button>
      </form>

      {/* 토스트 */}
      <div
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--card)] text-sm font-bold max-w-[90vw] text-center transition-all duration-300 ${
          toast ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3 pointer-events-none'
        }`}
      >
        생성할 플랫폼을 하나 이상 선택해주세요
      </div>

      <div ref={resultsRef} />

      {error && (
        <div className="mt-8 border-l-[3px] border-[#8a2a12] pl-3.5 py-2 flex gap-2 min-w-0">
          <span className="shrink-0">⚠</span>
          <span className="break-words min-w-0 text-sm">{error}</span>
        </div>
      )}

      {/* 결과 */}
      {/* 요청했으면 결과 영역을 연다. 성공한 게 있을 때만 열었더니,
          전부 실패한 경우 실패 카드까지 같이 사라져 아무 일도 없던 것처럼 보였다 */}
      {(isPending || hasResults || submittedPlatforms.size > 0) && !error && (
        <section className="mt-10">
          <h2 className="np-label border-t-[5px] border-[var(--ink)] pt-1.5">
            생성 결과{resultCount > 0 && ` · ${resultCount}개`}
          </h2>

          <div className="mt-5 space-y-5">
            {TEXT_PLATFORMS.filter((p) => submittedPlatforms.has(p)).map((platform) => {
              if (summaries?.[platform]) {
                return (
                  <SummaryCard
                    key={platform}
                    platform={platform}
                    text={summaries[platform]!}
                    previous={previous[platform]}
                    busy={busyPlatform === platform}
                    error={cardError[platform] ?? null}
                    onRegenerate={handleCardRegenerate}
                    onUndo={handleCardUndo}
                  />
                );
              }
              // 요청이 끝났는데 결과가 없으면 그 플랫폼은 실패한 것이다.
              // 스켈레톤을 남겨두면 영원히 생성 중인 것처럼 보인다.
              return isPending ? <SummarySkeleton key={platform} platform={platform} /> : null;
            })}

            {submittedPlatforms.has('instagram') &&
              (instagramPost ? (
                <InstagramCard
                  post={instagramPost}
                  onRegenerate={(n) => handleDeckRegenerate('instagram', n)}
                  regenerating={deckBusy === 'instagram'}
                  regenerateError={deckError.instagram ?? null}
                />
              ) : isPending ? (
                <SummarySkeleton platform="instagram" />
              ) : (
                <FailedCard platform="instagram" />
              ))}

            {submittedPlatforms.has('instagramPhoto') &&
              (instagramPhotoPost ? (
                <InstagramPhotoCard
                  post={instagramPhotoPost}
                  onImageChange={handleSlideImageChange}
                  onRegenerateImage={handleRegenerateImage}
                  isRegenerating={isRegeneratingImage}
                  imageError={imageError}
                  onRegenerate={(n) => handleDeckRegenerate('instagramPhoto', n)}
                  regenerating={deckBusy === 'instagramPhoto'}
                  regenerateError={deckError.instagramPhoto ?? null}
                  hasUnsplashKey={!!unsplashKey}
                  onOpenKeys={openKeyPanel}
                  showRecap={closing.recap1}
                  showFollow={closing.follow1}
                  onToggleRecap={(on) => setClosingPref('recap1', on)}
                  onToggleFollow={(on) => setClosingPref('follow1', on)}
                />
              ) : isPending ? (
                <SummarySkeleton platform="instagramPhoto" />
              ) : (
                <FailedCard platform="instagramPhoto" />
              ))}

            {submittedPlatforms.has('instagramPhoto2') &&
              (photo2Post ? (
                <InstagramPhoto2Card
                  post={photo2Post}
                  onImageChange={handlePhoto2ImageChange}
                  onRegenerateImage={handlePhoto2Image}
                  onGenerateAll={fillPhoto2Images}
                  engine={imageEngine}
                  onEngineChange={handleImageEngineChange}
                  hasKey={!!imageKeyFor(imageEngine)}
                  onOpenKeys={openKeyPanel}
                  isRegenerating={photo2ImageBusy}
                  pendingImages={photo2Pending}
                  imageError={photo2ImageError}
                  onRegenerate={handlePhoto2Regenerate}
                  regenerating={photo2Busy}
                  regenerateError={photo2Error}
                  showRecap={closing.recap2}
                  showFollow={closing.follow2}
                  onToggleRecap={(on) => setClosingPref('recap2', on)}
                  onToggleFollow={(on) => setClosingPref('follow2', on)}
                />
              ) : isPending ? (
                <SummarySkeleton platform="instagramPhoto2" />
              ) : (
                <FailedCard platform="instagramPhoto2" reason={photo2Error} />
              ))}
          </div>
        </section>
      )}
    </main>
  );
}
