export type Provider = 'anthropic' | 'google' | 'openai';

export interface ProviderConfig {
  label: string;
  keyPlaceholder: string;
  keyHelpUrl: string;
  keyHelpLabel: string;
  defaultModel: string;
}

export const PROVIDERS: Record<Provider, ProviderConfig> = {
  anthropic: {
    label: 'Claude (Anthropic)',
    keyPlaceholder: 'sk-ant-...',
    keyHelpUrl: 'https://console.anthropic.com',
    keyHelpLabel: 'console.anthropic.com',
    defaultModel: 'claude-haiku-4-5-20251001',
  },
  google: {
    label: 'Gemini (Google)',
    keyPlaceholder: 'AIza...',
    keyHelpUrl: 'https://aistudio.google.com/app/apikey',
    keyHelpLabel: 'aistudio.google.com',
    defaultModel: 'gemini-2.5-flash',
  },
  openai: {
    label: 'ChatGPT (OpenAI)',
    keyPlaceholder: 'sk-...',
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    keyHelpLabel: 'platform.openai.com',
    defaultModel: 'gpt-4o-mini',
  },
};

export interface PlatformMeta {
  /** 신문 섹션 번호 — 지면 순서를 그대로 쓴다 */
  no: string;
  label: string;
  /** 잉크 톤으로 옮긴 플랫폼 식별색 */
  color: string;
}

/**
 * Reddit 은 영문이라 같은 지시를 그대로 줄 수 없다.
 * english 쪽은 한국어 지시의 번역이 아니라, 레딧에서 통하는 결로 다시 썼다.
 */
export const TONES = [
  {
    key: 'casual', label: '캐주얼하게',
    instruction: '친구에게 말하듯 편안한 구어체로. 격식은 빼되 내용은 유지.',
    english: 'Loosen it up. Write the way you would in a comment thread — contractions, short sentences, no throat-clearing.',
  },
  {
    key: 'professional', label: '전문적으로',
    instruction: '업무 문서 수준의 정제된 문장으로. 감탄사와 이모지는 줄인다.',
    english: 'Tighten it up. Precise, measured, no slang. Still a person writing, not a press release.',
  },
  {
    key: 'friendly', label: '친근하게',
    instruction: '따뜻하고 다정한 말투로. 독자를 배려하는 어조.',
    english: 'Warmer. Acknowledge the reader, admit what you are unsure about, invite them in.',
  },
  {
    key: 'assertive', label: '단호하게',
    instruction: '주장을 분명히 드러내는 단정적인 어조로. 군더더기를 걷어낸다.',
    english: 'Take a position and defend it. Lead with the claim, cut the hedging, keep the evidence.',
  },
] as const;

export type Tone = (typeof TONES)[number]['key'];

/** 카드 하나를 다시 만들 때 쓰는 지시 */
export type RegenerateMode = 'regenerate' | 'shorter' | Tone;

export interface PlatformSummaries {
  twitter: string;
  thread: string;
  linkedin: string;
  geekNews: string;
  /** 유일한 영문 플랫폼. 다른 카드와 규칙이 전혀 다르다 */
  reddit: string;
  /** 직장인 대상 장문. 공감으로 열고 인사이트로 닫는다 */
  remember: string;
  /** 커뮤니티. 존댓말과 본문 요약이 규칙으로 걸려 있다 */
  clien: string;
}

export type TextPlatform = keyof PlatformSummaries;
/**
 * 카드 묶음으로 그려지는 플랫폼. 글 카드가 아니라서 글자 수 제한도,
 * 복사·다시 생성 같은 글 카드용 동작도 없다.
 */
export const CARD_PLATFORMS = ['instagram', 'instagramPhoto', 'instagramPhoto2'] as const;
export type CardPlatform = (typeof CARD_PLATFORMS)[number];

/** 자기 프롬프트로 따로 부르는 글 플랫폼. 공용 JSON 호출에 끼지 않는다 */
export const OWN_PROMPT_PLATFORMS = ['reddit', 'remember', 'clien'] as const;

export type Platform = TextPlatform | CardPlatform;

export type InstagramSlideLayout = 'cover' | 'content' | 'stat' | 'outro';

export interface InstagramSlide {
  slide_number: number;
  layout?: InstagramSlideLayout;
  headline: string;
  body?: string;
  background_color: string;
  accent_color: string;
  // cover
  label?: string;
  // content
  keyword?: string;
  // stat
  stat_value?: string;
  stat_unit?: string;
  stat_badge?: string;
  source?: string;
  // outro
  /** 밑줄이 그어지는 안내 문구 */
  cta?: string;
  /** 카드 맨 아래 주소·핸들 */
  handle?: string;
}

export interface InstagramPost {
  title: string;
  slides: InstagramSlide[];
  caption: string;
  /**
   * 원문 레터 말미의 다음 편 예고를 카드 2줄로 줄인 것.
   * 예고가 없는 글이면 비어 있다.
   */
  next_story?: string;
}

export interface InstagramPhotoSlide extends InstagramSlide {
  image_url: string;
}

/** 사진 카드 #2 의 한 장 */
export interface Photo2Slide {
  slide_number: number;
  /** 좌상단 알약 배지. "PINK TEAM · 지휘관 피클" 처럼 두 토막 */
  badge: string;
  /** 두 줄. 강조할 구간을 *별표* 로 감싼다 */
  headline: string;
  /** 두 줄 내외의 보조 설명 */
  body: string;
  /** 이 장에 그릴 그림을 만들 때 쓸 영문 묘사 */
  image_prompt: string;
  image_url: string;
}

export interface InstagramPhoto2Post {
  title: string;
  /** 모든 장 아래에 같이 깔리는 시리즈 한 줄 */
  series: string;
  slides: Photo2Slide[];
  caption: string;
  /**
   * 다음 편 예고 두 줄. 요약 장 아래에 들어간다.
   * 원문에 예고가 없으면 빈 문자열이고, 그러면 목차가 그 자리까지 내려온다.
   */
  next_story?: string;
}

export interface InstagramPhotoPost {
  title: string;
  slides: InstagramPhotoSlide[];
  caption: string;
  next_story?: string;
}

/** 첫 생성 때 추출한 원문. 재생성 시 다시 긁지 않으려고 클라이언트가 들고 있는다 */
export interface SourceDoc {
  title: string;
  content: string;
}

export interface SummarizeResult {
  summaries: Partial<PlatformSummaries>;
  instagramPost: InstagramPost | null;
  instagramPhotoPost: InstagramPhotoPost | null;
  instagramPhoto2Post: InstagramPhoto2Post | null;
  /** 사진 카드 #2 만 실패했을 때의 이유. 나머지 결과는 그대로 돌려준다 */
  photo2Error?: string;
  source: SourceDoc;
  error?: never;
}

export interface SummarizeError {
  summaries?: never;
  instagramPost?: never;
  instagramPhotoPost?: never;
  instagramPhoto2Post?: never;
  photo2Error?: never;
  source?: never;
  error: string;
}

export const ALL_PLATFORMS: Platform[] = [
  'twitter', 'thread', 'linkedin', 'geekNews', 'remember', 'clien', 'reddit',
  'instagram', 'instagramPhoto', 'instagramPhoto2',
];

/**
 * 글 카드로 그려지는 플랫폼.
 *
 * 전에는 "instagram 과 instagramPhoto 만 빼기"로 적어두었다. 그 목록은
 * 플랫폼을 더할 때마다 손으로 고쳐야 했고, 사진 카드 #2 를 더하면서
 * 빠뜨려 글 카드로 그리려다 화면이 통째로 죽었다.
 * 이제 카드 묶음 목록을 빼는 방식이라 한쪽만 고치면 끝난다.
 */
export const TEXT_PLATFORMS: TextPlatform[] = ALL_PLATFORMS.filter(
  (p): p is TextPlatform => !(CARD_PLATFORMS as readonly string[]).includes(p),
);

/** 한 번의 JSON 호출로 함께 만드는 플랫폼 */
export const JSON_PLATFORMS: TextPlatform[] = TEXT_PLATFORMS.filter(
  (p) => !(OWN_PROMPT_PLATFORMS as readonly string[]).includes(p),
);

/**
 * 글자 수 상한을 화면에 보여줄 플랫폼.
 * Reddit·리멤버는 결과물 안에 제목 후보와 확인용 메모가 함께 담겨서,
 * 전체 글자 수를 상한과 나란히 두면 지켜야 할 기준처럼 보인다.
 */
export const SHOWS_CHAR_LIMIT = (p: TextPlatform): boolean =>
  p !== 'reddit' && p !== 'remember' && p !== 'clien';

export const PLATFORM_LABELS_ALL: Record<Platform, string> = {
  twitter: '𝕏 Twitter',
  thread: '🧵 Thread',
  linkedin: '💼 LinkedIn',
  geekNews: '🤓 Geek News',
  instagram: '📸 Instagram',
  instagramPhoto: '🖼️ 사진 카드 #1',
  instagramPhoto2: '🎨 사진 카드 #2',
  reddit: '👽 Reddit',
  remember: '💼 리멤버',
  clien: '🧃 클리앙',
};

export type SummarizeResponse = SummarizeResult | SummarizeError;

/**
 * 카드 묶음의 총 장수. 화면에 보이는 수이고, 마지막 마무리 장을 포함한다.
 * 처음에는 기본값으로 만들고, 그 뒤에는 골라서 다시 만든다.
 */
export const CARD_COUNTS = [5, 6, 7, 8, 9, 10] as const;
export const DEFAULT_CARD_COUNT = 8;

/**
 * 사진 카드 #2 는 장당 이미지를 생성해야 해서 길게 끌고 갈 이유가 없다.
 * 마무리 장을 따로 붙이지 않고, 고른 수가 그대로 전체 장수다.
 */
export const CARD2_COUNTS = [3, 4, 5, 6] as const;

/**
 * 사진 카드 #2 의 그림을 어느 쪽으로 만들지.
 * 앤트로픽은 이미지 생성 모델이 없어서 후보가 아니다.
 */
export const IMAGE_ENGINES = [
  { key: 'openai', label: 'OpenAI', provider: 'openai' as Provider, help: 'platform.openai.com' },
  { key: 'gemini', label: 'Gemini', provider: 'google' as Provider, help: 'aistudio.google.com' },
] as const;

export type ImageEngine = (typeof IMAGE_ENGINES)[number]['key'];
export const DEFAULT_IMAGE_ENGINE: ImageEngine = 'openai';
export const DEFAULT_CARD2_COUNT = 4;

export const PLATFORM_LIMITS: Record<keyof PlatformSummaries, number> = {
  // X 는 글자가 아니라 가중치로 센다 (한글·이모지 2, URL 23). lib/platform-length.ts 참고
  twitter: 280,
  thread: 500,
  linkedin: 800,
  geekNews: 1200,
  // Reddit 은 글자가 아니라 단어로 길이를 센다 (Deep Dive 가 900단어).
  // 게다가 제목 후보·주의사항까지 함께 나오므로, 이 값은 자르기 위한
  // 기준이 아니라 터무니없이 길 때만 걸리는 상한이다
  reddit: 9000,
  // 게시글 본문은 800~1,500자지만 제목 후보와 확인용 메모가 함께 나온다.
  // 자르기 위한 기준이 아니라 터무니없이 길 때만 걸리는 상한이다
  remember: 7000,
  // 본문은 1,000~2,000자지만 제목과 확인용 메모가 함께 나온다
  clien: 8000,
} as const;

export const PLATFORM_LABELS: Record<keyof PlatformSummaries, string> = {
  twitter: '𝕏 Twitter',
  thread: '🧵 Thread',
  linkedin: '💼 LinkedIn',
  geekNews: '🤓 Geek News',
  reddit: '👽 Reddit',
  remember: '💼 리멤버',
  clien: '🧃 클리앙',
};

export const PLATFORM_META: Record<Platform, PlatformMeta> = {
  twitter:        { no: '01', label: '𝕏 Twitter',  color: '#14120e' },
  thread:         { no: '02', label: 'Thread',     color: '#3b352a' },
  linkedin:       { no: '03', label: 'LinkedIn',   color: '#1b3a55' },
  geekNews:       { no: '04', label: 'Geek News',  color: '#7a3d12' },
  remember:       { no: '05', label: '리멤버',      color: '#1f5e4a' },
  clien:          { no: '06', label: '클리앙',      color: '#2f4858' },
  reddit:         { no: '07', label: 'Reddit',     color: '#9c3416' },
  instagram:       { no: '08', label: 'Instagram',    color: '#6e1b33' },
  instagramPhoto:  { no: '09', label: '사진 카드 #1', color: '#6e1b33' },
  instagramPhoto2: { no: '10', label: '사진 카드 #2', color: '#2f5fa8' },
};
