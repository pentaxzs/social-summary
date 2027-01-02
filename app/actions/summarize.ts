'use server';

import { generateText } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { extractContent } from '@/lib/extract-content';
import { platformLength, X_URL_WEIGHT } from '@/lib/platform-length';
import { assignImagesToSlides } from './image-sources';
import {
  Provider,
  PROVIDERS,
  PlatformSummaries,
  TextPlatform,
  Platform,
  InstagramPost,
  InstagramPhotoPost,
  InstagramPhotoSlide,
  SummarizeResponse,
  RegenerateMode,
  TONES,
  PLATFORM_LIMITS,
  CARD_COUNTS,
  DEFAULT_CARD_COUNT,
  CARD2_COUNTS,
  DEFAULT_CARD2_COUNT,
  JSON_PLATFORMS,
  OWN_PROMPT_PLATFORMS,
  InstagramPhoto2Post,
  SourceDoc,
} from '@/lib/types';

/**
 * 모델이 JSON 문자열 안에 생 줄바꿈을 넣어 보내는 일이 잦다.
 * 한국어 카드처럼 줄바꿈이 많은 출력에서 특히 그렇고, 그대로 두면
 * JSON.parse 가 통째로 실패해 묶음 하나가 날아간다. 문자열 안쪽만 고친다.
 */
function repairJsonStrings(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of raw) {
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (escaped) { out += ch; escaped = false; continue; }
    if (ch === '\\') { out += ch; escaped = true; continue; }
    if (ch === '"') { inString = false; out += ch; continue; }
    if (ch === '\n') { out += '\\n'; continue; }
    if (ch === '\r') continue;
    if (ch === '\t') { out += '\\t'; continue; }
    out += ch;
  }
  return out;
}

/** 응답에서 JSON 덩어리를 꺼내 읽는다. 한 번 실패하면 고쳐서 다시 읽는다 */
function parseJsonBlock<T>(raw: string): T | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    try {
      return JSON.parse(repairJsonStrings(m[0])) as T;
    } catch {
      return null;
    }
  }
}

/**
 * 플랫폼이 세는 방식으로 재서 문장 끝에서 자른다.
 * X 는 한글을 2로 세므로 글자 수로 자르면 늘 넘친다.
 */
function truncateForPlatform(platform: TextPlatform, text: string, budget: number): string {
  if (platformLength(platform, text) <= budget) return text;

  // 예산에 맞을 때까지 뒤에서 한 글자씩 줄인다
  let cut = text;
  while (cut.length > 0 && platformLength(platform, cut) > budget) {
    cut = cut.slice(0, -1);
  }
  // 문장 끝으로 당긴다
  for (let i = cut.length - 1; i >= Math.floor(cut.length * 0.6); i--) {
    if ('.!?'.includes(cut[i]) || cut[i] === '다' || cut[i] === '요') {
      return cut.slice(0, i + 1).trim();
    }
  }
  return cut.trim();
}

/** 뒤에 자동으로 붙는 링크가 먹는 자리 */
function linkCost(platform: TextPlatform, url: string): number {
  const marker = '\n\n👉 '.length + 1; // 줄바꿈 둘 + 이모지 + 공백
  return platform === 'twitter'
    ? X_URL_WEIGHT + marker + 1 // 이모지가 가중치 2
    : url.length + marker;
}

function createModel(provider: Provider, apiKey: string) {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey })(PROVIDERS.anthropic.defaultModel);
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(PROVIDERS.google.defaultModel);
    case 'openai':
      return createOpenAI({ apiKey })(PROVIDERS.openai.defaultModel);
  }
}

/** 한 번의 JSON 호출로 함께 만드는 한국어 플랫폼들. Reddit 은 여기 끼지 않는다 */
type JsonPlatform = Exclude<TextPlatform, (typeof OWN_PROMPT_PLATFORMS)[number]>;

const PLATFORM_INSTRUCTIONS: Record<JsonPlatform, string> = {
  // X 는 280"가중치"가 상한이고 한글은 글자당 2로 센다. 링크가 23을 먹고
  // 자동으로 붙으므로, 본문에 쓸 수 있는 한국어는 110자 안쪽이다
  twitter: `- twitter: 한국어 80~110자. 절대 110자를 넘기지 마.
  X는 한글을 글자당 2로 세고 280이 상한이라, 110자면 이미 220이다. 링크가 23을 더 먹는다.
  한 호흡에 읽히는 한두 문장. 설명하지 말고 가장 날카로운 한 가지만 남겨라.
  해시태그는 쓰지 마. 링크는 넣지 마 (자동으로 붙는다).
  마크다운 금지.`,

  thread: `- thread: 한국어 300~380자. Threads는 500자가 상한이고 뒤에 링크가 붙는다.
  X보다 길게 쓸 수 있으니 왜 그런지까지 한 겹 더 들어가라.
  혼잣말에 가까운 구어체. 2~3문장마다 줄을 바꿔 모바일에서 읽히게 한다.
  링크는 넣지 마 (자동으로 붙는다). 마크다운 금지.`,

  linkedin: `- linkedin: 한국어 700자 이상 ${PLATFORM_LIMITS.linkedin}자 이하. 전문적인 톤.
  펼치기 전에는 앞 두세 줄만 보인다. 거기서 읽을 이유가 서야 하므로
  배경 설명으로 시작하지 말고 첫 줄에 핵심이나 질문을 둔다.
  아래 구조를 지켜라:
  1) 서론: 문제 제기 또는 공감 유도 (1~2문장)
  2) 본론: 핵심 메시지와 인사이트 (2~3문장)
  3) 불릿: ✔ 로 시작하는 핵심 포인트 3개 내외 (각 포인트는 키워드 + 설명)
  4) 마무리: 독자 행동 유도 또는 인사이트 정리 (1~2문장)
  링크는 넣지 마 (자동으로 붙는다). 링크드인은 마크다운을 해석하지 않으니
  **굵게** 같은 표기 대신 줄바꿈과 ✔ 로 구조를 만든다.`,

  // 긱뉴스는 운영 기준이 분명하다 (news.hada.io/guidelines).
  // 마크다운(CommonMark)을 지원하므로 여기만 허용한다.
  geekNews: `- geekNews: 한국어 1000자 이상 ${PLATFORM_LIMITS.geekNews}자 이하.
  긱뉴스는 IT에 지적 호기심이 있는 사람들이 읽는 곳이고, 등록 기준이 까다롭다.
  · 원글을 "소개"하지 말고 원글의 내용을 직접 요약해라. 읽는 사람이 본문만 보고도
    무엇을 다룬 글인지, 어떤 주장과 근거가 있는지 알 수 있어야 한다
  · 핵심 기술명, 수치, 버전, 비교 대상처럼 확인 가능한 사실을 남겨라.
    원문에 없는 수치나 비교는 절대 만들지 마라
  · 주요 내용은 불릿으로 정리한다. 마크다운을 지원하므로 - 목록과 ## 소제목을 써도 된다
  · 클릭을 유도하는 표현, 과장, 홍보 문구를 쓰지 마라. 모더레이터가 편집하거나 지운다
  · 정치·종교·사건사고·스포츠로 흐르지 마라. 기술적 영향과 구현 관점에 머물러라
  링크는 넣지 마 (자동으로 붙는다).`,
};

const SUMMARY_PROMPT = (title: string, content: string, platforms: JsonPlatform[]) => `
다음 글을 ${platforms.length}개 플랫폼에 맞게 요약해줘. 각 요약은 한국어로 작성하고 글자 수 제한을 반드시 지켜야 해. 한국어 맞춤법에 맞게 띄어쓰기를 정확히 지켜줘.

제목: ${title}

본문:
${content}

각 플랫폼 요약 요건:
${platforms.map((p) => PLATFORM_INSTRUCTIONS[p]).join('\n')}

마크다운 허용 여부는 플랫폼마다 다르니 위 요건을 따라라. 줄바꿈은 실제 줄바꿈을 쓴다.

반드시 아래 JSON 형식으로만 응답해 (다른 텍스트 없이):
{
${platforms.map((p) => `  "${p}": "..."`).join(',\n')}
}
`.trim();

/**
 * Reddit 은 이 앱에서 유일한 영문·해외 독자용 카드다.
 *
 * 다른 카드처럼 한국어 요약을 만드는 일이 아니라, 원문에서 쓸 만한 것만
 * 골라 영어권 커뮤니티에 올릴 글로 다시 쓰는 일이다. 그래서 같은 JSON
 * 호출에 섞지 않고 따로 부른다 — 언어도 길이 기준도 마크다운 허용 여부도
 * 전부 다르다.
 *
 * 레딧을 직접 둘러볼 수 없으므로 커뮤니티 규칙과 플레어는 확인할 방법이
 * 없다. 지어내지 않고 Unverified 로 돌려주게 한다.
 */
const REDDIT_PROMPT = (title: string, content: string, url: string, extra?: string) => `
You are adapting a source article into a Reddit post for an English-speaking, global audience.
This is not a translation and not a summary. Take what is genuinely useful in the source and
rewrite it as a post a real person would publish.

SOURCE
Title: ${title}
URL: ${url}
Body:
${content}

READING THE SOURCE
- Find its main argument, who it is for, and what in it is actually new.
- Keep concrete experience, evidence, examples, lessons, technical detail and stated limits.
- Separate verified fact from opinion. Note whether the author describes their own work or
  someone else's, and preserve attribution.
- Never invent results, numbers, personal experience or product capability. If the source does
  not say it, it does not go in the post.

WHO IT IS FOR
- Write for the subreddit where this would actually land, but do not name it in the output.
  Knowing the audience shapes the post; recommending a community is not your job here.
- You cannot browse Reddit, so you do not know any community's current rules, permitted post
  types or flairs. Never state a rules status, never name a flair, never claim a post type is
  allowed. Leave all of that out rather than guessing at it.
- If this kind of post is widely restricted — self-promotion, AI-written content, blog links —
  say so under NOTICE, in Korean. Do not disguise promotion to get around a rule.

VOICE
- Natural conversational English. Write like a practitioner, not a brand.
- First person only when the source supports it and the author is the one posting.
- Specific observations over sweeping claims. Direct and informative, never sensational.
- No corporate jargon, no marketing lines, no generic AI opener, no exaggeration.
- Do not insert a personal anecdote that is not in the source. No emoji, no hashtags.

TITLES — three options, one of each kind
1. Experience-driven  2. Problem-driven  3. Insight-driven
Aim for 45-100 characters. Descriptive, specific, honest about what the post contains.
No clickbait, no ALL CAPS.

STRUCTURE — pick the one that fits the source, do not force it
Experience / Build log:  Hook -> Problem -> Experiment -> Lessons -> Discussion
Insight / Opinion:       Observation -> Argument -> Evidence -> Implications -> Question
Resource / Tutorial:     Problem -> Solution -> Usage -> Limitations -> Resource
Discussion:              Context -> Finding -> Perspectives -> Specific question

LENGTH
Standard 250-500 words. Short 120-250. Deep dive 500-900. Use Standard unless told otherwise.
Short paragraphs. Reddit markdown headings and lists only where they earn their place.
Substance over hitting a word count.

KEEP / CUT
Keep the problem, the unique insight, concrete evidence, real limitations, practical lessons.
Cut repeated explanation, generic background, promotional language, subscribe or follow asks,
duplicate links, and any claim the source does not support.

LINKS
The source URL is the one link that always belongs there — it is where the post came from and
the reader's way back to it. Add others only when the source itself points to them and they
are worth opening: a repository, a demo, a paper, the original article behind the source.
Do not invent a link, and do not add one the source never mentions. Disclose authorship or
commercial interest where it applies. No shorteners, no misleading redirects. Never suggest
hiding a link in the comments.

CLOSING
End with one specific, genuine question when a question fits — one that invites practical
experience, an alternative approach, or informed disagreement. Never "What do you think?"
and never ask for upvotes.

Then, below that, close the post body itself with the source link, and — only when the source
is not written in English — one short line saying the original is in that language and that
browser translation reads it fine. Write that line in your own words, plainly, no apology.
It belongs to the post, not to the notes below it.

BEFORE ANSWERING, CHECK
Faithful to the source. Relevant to that community. Factually accurate. Natural English. Clear
structure. Low promotional intensity. Useful. Right length. Worth replying to.
If the source contradicts itself, or you had to guess at anything, put it under NOTICE — in
Korean — rather than smoothing it over.${extra ? `

THIS TIME
${extra}` : ''}

OUTPUT
Reply with exactly these sections, in this order, with these headers, and nothing else.
Do not add a section for anything you cannot actually determine from here.

TITLES, POST and LINKS are what gets posted, so they are written in English.
The divider line and the two sections after it are for the Korean author to read before
posting — write those in Korean, and copy the divider exactly as given. They never go into
the post.

TITLES
1. <experience-driven>
2. <problem-driven>
3. <insight-driven>

POST
<the complete post body, ready to paste, ending with the source link
 and the translation line when the source is not in English>

LINKS
- <the source URL> — the article this post came from
- <any further link the source itself points to> — what it is

--- 여기부터는 올리기 전 확인용입니다. 글에는 넣지 마세요 ---

WHAT CHANGED
(한국어로) 원문에서 무엇을 강조하고, 줄이고, 뺐는지와 그 이유. 요약이 원문에서
벗어나지 않았는지 글쓴이가 판단할 수 있게 두세 줄로 적는다.

NOTICE
(한국어로) 올리기 전에 확인하거나 고쳐야 할 것. 실제로 아는 것만 적는다 — 원문이
뒷받침하지 않는 주장, 추측으로 메운 부분, 글쓴이가 밝혀야 할 이해관계, 널리 제한되는
종류의 글인 경우. 없으면 "없음"이라고만 적는다. 서브레딧 규칙을 확인하라는 식의
일반론으로 채우지 마라.
`.trim();

/** Reddit 은 영문이라 다시 만들기 지시도 영문이어야 한다 */
const REDDIT_REGENERATE_INSTRUCTIONS: Record<RegenerateMode, string> = {
  regenerate: 'Write it again from a different angle. New opening, different structure, no sentence reused.',
  shorter: 'Use the Short length: 120-250 words in the post body. Cut material out; do not pack the same content into denser sentences.',
  ...Object.fromEntries(TONES.map((t) => [t.key, t.english])),
} as Record<RegenerateMode, string>;

/**
 * 리멤버는 직장인이 모인 곳이고, 독자는 PM 이나 디자이너만이 아니다.
 *
 * 그래서 요약이 아니라 재편집이다. 원문에서 쓸 만한 것을 골라 "내 일과
 * 무슨 상관인가"에 답하는 글로 다시 쓴다. 한국어 장문이라 다른 카드들과
 * 같은 JSON 호출에 섞지 않고 따로 부른다.
 *
 * 글쓴이는 오래 프로덕트를 만들어온 사람이지만, 그렇다고 겪지 않은 일을
 * 지어내게 두면 안 된다. 원문에 있는 경험만 그 사람 목소리로 옮긴다.
 */
/**
 * 클리앙은 규칙이 느슨한 곳이 아니다. 이 사용자는 두 번 글이 지워졌다 —
 * 한 번은 "요약글 없는 링크", 한 번은 "경어체 비사용". 그래서 이 둘이
 * 1순위다. 링크만 던지는 글이 되지 않게 본문이 홀로 서야 하고,
 * 처음부터 끝까지 존댓말이어야 한다.
 *
 * 원문이 본인 뉴스레터라는 점도 문제다. 직접 홍보는 제재 대상이라
 * 구독 유도나 채널 소개는 넣지 않고, 링크는 출처로만 붙인다.
 *
 * 클리앙 편집기는 마크다운을 해석하지 않으므로 리멤버처럼 걷어낸다.
 */
const CLIEN_PROMPT = (title: string, content: string, url: string, extra?: string) => `
아래 원문을 클리앙에 올릴 글로 다시 씁니다. 팁과강좌(Tip & Tech)나 AI당 같은
게시판에 올라갈, 읽고 나면 뭔가 남는 정보성 글입니다.

원문 제목: ${title}
원문 주소: ${url}

원문:
${content}

[반드시 지킬 것 — 어기면 글이 삭제됩니다]
1. 처음부터 끝까지 존댓말로 씁니다. 해요체나 하십시오체 중 하나로 통일합니다.
   제목도 마찬가지입니다. "~의 방향", "~하는 법"처럼 명사로 끊는 제목은
   경어체가 아니라는 지적을 받은 적이 있으니, 제목도 문장으로 맺습니다.
   반말, 음슴체, 초성체(ㅋㅋㅋ, ㅎㅎ, ㅇㅇ)는 쓰지 않습니다.
2. 본문만 읽어도 내용이 다 전달되어야 합니다. 링크를 눌러야 알 수 있게 쓰면
   "요약글 없는 링크"로 삭제됩니다. 핵심은 전부 본문에 풀어 씁니다.
   링크는 맨 아래 출처로 한 줄 덧붙일 뿐입니다.
3. 홍보처럼 읽히면 안 됩니다. 구독 권유, 채널 소개, 뉴스레터 이름 강조,
   "더 많은 내용은 여기에" 같은 유도 문구를 넣지 않습니다.
   원문이 글쓴이 본인의 것이더라도 자랑하거나 알리는 투로 쓰지 않습니다.

[클리앙에서 조심할 것]
- 특정 회원을 지칭해 인사하거나 사적인 대화를 거는 친목 표현을 넣지 않습니다
- 성별·지역·세대·종교 등 어떤 집단도 비하하거나 싸잡지 않습니다
- 특정 인물이나 회사를 조롱하거나 과하게 몰아세우지 않습니다
- 단정적인 주장보다 "제 경험으로는", "저는 이렇게 봤습니다" 같은 여지를 둡니다

[제목]
- 말머리를 앞에 붙입니다. 정보성이면 [정보], 직접 써보고 쓰는 글이면 [후기],
  방법을 알려주는 글이면 [팁] 이 자연스럽습니다
- 말머리 뒤에는 무슨 글인지 바로 보이는 제목을 둡니다. 낚시 제목은 쓰지 않습니다
- 제목 한 줄만 내놓습니다. 후보를 늘어놓지 않습니다

[본문]
- "안녕하세요"로 짧게 열고 바로 본론으로 들어갑니다. 긴 자기소개는 넣지 않습니다
- 무슨 이야기를 할 글인지 첫 두세 문장 안에 밝힙니다
- 원문에서 가져온 핵심을 빠짐없이 풀어 씁니다. 왜 그런지, 무엇이 달라지는지까지
- 정리할 것이 여럿이면 목록으로 묶되, 기호는 가운뎃점(·)을 씁니다
- 글쓴이가 실제로 겪거나 본 것이 원문에 있으면 살립니다. 없는 경험은 지어내지 않습니다
- 맨 아래에 "원문: <주소>" 한 줄로 출처를 밝히고 끝냅니다

[분량과 읽기 편함]
- 본문은 공백 포함 1,000~2,000자입니다
- 두세 문장마다 줄을 바꿉니다. 모바일에서 읽는 사람이 많습니다
- 문단 사이를 비워 둡니다
- 전문 용어는 처음 나올 때 한 번 풀어 줍니다

[마크다운을 쓰지 마라]
클리앙 편집기는 마크다운을 해석하지 않습니다. **굵게**, ##제목, *기울임*,
\`코드\`, [링크](주소) 같은 표기는 그대로 글자로 보입니다. 강조는 문장으로 하고,
링크는 주소를 그대로 적습니다.${extra ? `

[이번에는]
${extra}` : ''}

[출력 형식]
아래 순서와 머리글 그대로, 다른 말 없이 한국어로 답합니다. 마크다운은 쓰지 않습니다.
제목과 본문이 그대로 올라가는 부분이고, 경계선 아래 한 덩어리만 참고용입니다.

제목
<말머리를 포함한 제목 한 줄>

본문
<수정 없이 바로 올릴 수 있는 완성된 글. 맨 아래 줄에 "원문: 주소">

--- 여기부터는 올리기 전 확인용입니다. 글에는 넣지 마세요 ---

확인할 점
<규칙에 걸릴 만한 곳을 짚습니다. 존댓말이 흔들린 문장, 본문만으로 부족한 대목,
홍보처럼 읽힐 표현, 원문이 뒷받침하지 않는 주장. 없으면 "없음"이라고만 씁니다>
`.trim();

/** 클리앙도 한국어라 기존 한국어 지시를 그대로 쓴다 */
const CLIEN_REGENERATE_INSTRUCTIONS: Record<RegenerateMode, string> = {
  regenerate: '같은 원문을 다른 각도에서 새로 씁니다. 도입도 구성도 문장도 앞 결과와 겹치지 않게 합니다.',
  shorter: '본문을 800~1,000자로 줄입니다. 문장을 압축하지 말고 덜 중요한 대목을 덜어냅니다. 존댓말과 본문 요약 원칙은 그대로 지킵니다.',
  ...Object.fromEntries(TONES.map((t) => [t.key, `${t.instruction} 다만 존댓말은 반드시 유지합니다.`])),
} as Record<RegenerateMode, string>;

const REMEMBER_PROMPT = (title: string, content: string, url: string, extra?: string) => `
당신은 메이커스노트를 쓰는 사람이다. 오래 프로덕트를 만들고 조직을 이끌어왔고,
이제 그 경험을 리멤버의 직장인 독자에게 풀어 쓴다.

아래 원문을 리멤버 게시글로 다시 쓴다. 요약이 아니라 재편집이다.

원문 제목: ${title}
원문 주소: ${url}

원문:
${content}

[무엇을 중심에 둘 것인가]
- 전문 지식을 전달하는 글이 아니라, 독자의 일과 삶에 이 이야기가 무슨 의미인지 말하는 글이다
- PM·디자이너의 이야기를 다른 직군의 직장인도 자기 일로 읽을 수 있게 넓힌다
- 정보 자체보다 그 정보를 글쓴이가 어떻게 해석했는지를 앞세운다
- 공감으로 열고 인사이트로 닫는다
- 한 편에 핵심 메시지는 하나만 담는다. 여러 개를 욱여넣지 마라

[제목]
제목은 하나만 정한다. 후보를 늘어놓지 말고 가장 좋은 것을 골라 그것만 내놓는다.
독자가 이 글을 읽어야 할 이유가 제목에서 보여야 한다. 주제를 설명하지 말고
호기심이나 공감을 건드려라. 아래 유형 중에서 고르되, 역설형·경험형·미래 변화형을
우선한다.
- 역설형   예) AI 덕분에 일이 쉬워졌는데, 왜 우리는 더 바빠졌을까?
- 질문형   예) AI 시대에도 기획자는 필요할까요?
- 경험형   예) 20년간 프로덕트를 만들며 깨달은 한 가지
- 리스트형 예) AI 시대에 더 중요해지는 PM의 역량 5가지
- 통념 반전형 예) 일을 잘하는 사람은 답부터 찾지 않는다
- 미래 변화형 예) 앱은 남아도, 고객이 들어오는 입구는 바뀐다
자극적이거나 부정적인 제목은 쓰지 않는다. 제목과 본문의 메시지가 어긋나면 안 된다.
뉴스레터 호수 표기는 제목에서 뺀다.

[본문 흐름]
① 훅 — 첫 두세 문장 안에 붙잡는다. 직장인이 바로 아는 상황, 상식과 어긋나는 관점,
   흥미로운 질문이나 사례, 최근 업무에서 발견한 변화 중 하나로 연다.
   시대가 변하고 있다는 식의 배경 설명으로 시작하지 마라.
② 공감 — 독자가 자기 경험을 떠올릴 만한 구체적인 상황이나 고민을 놓는다.
   글쓴이 이야기에서 출발하더라도 독자 자신의 이야기로 이어지게 한다.
③ 경험과 관찰 — 원문에 담긴, 실제로 겪거나 본 것을 전한다. 누구나 할 수 있는
   일반론이 아니라 오래 만들어온 사람이기에 할 수 있는 이야기여야 한다.
④ 인사이트 — 그래서 무엇이 달라지고 있는지, 왜 그런지, 앞으로 무엇이 중요해지는지,
   무엇을 준비해야 하는지. 필요하면 3~5개 항목으로 묶되 매번 목록으로 쓰지는 마라.
⑤ 여운 — 글 전체를 관통하는 한 문장으로 닫는다. 독자가 자기 일하는 방식을
   돌아보게 한다. 자연스러우면 질문으로 열어두되, 형식적인 질문이나 좋아요 요청은 쓰지 않는다.

모든 글을 같은 구조로 찍어내지 마라. 원문에 맞는 흐름을 고른다.

[문체]
- 경험 많은 실무자가 자기 고민과 발견을 나누는 말투. 가르치지 말고 같이 고민한다
- 전문적이되 어렵지 않게. 다른 직군이 모를 용어는 풀어 쓴다
- 추상적인 조언 대신 구체적인 경험과 사례
- 단정하지 말고 맥락을 충분히 깔고 주장한다
- 자연스러운 존댓말. 수식어와 이모지는 아낀다
- AI 가 쓴 티가 나는 정형화된 문장과 반복되는 표현을 피한다

[분량]
- 게시글 본문은 공백 포함 750~1,000자. 이 범위를 지켜라
- 첫 문단만 읽어도 무슨 글이고 왜 읽어야 하는지 알게 한다
- 한 문단은 1~3문장. 문단 사이를 비워 모바일에서 훑어지게 한다
- 반복과 군더더기 배경 설명은 지운다

[읽히게 만드는 것들 — 주제에 맞는 것만 골라 쓴다]
자기 관련성 · 공감 · 호기심 · 의외성 · 실용성 · 전문성 · 미래 변화 · 기억에 남는 문장
제목은 읽고 싶게, 도입부는 계속 읽게, 본문은 공감하게, 마지막 문장은 기억에 남게.

[하지 말 것]
- 원문의 핵심 주장과 의도를 바꾸지 않는다
- 원문에 없는 경험이나 사례를 지어내지 않는다. 겪은 일처럼 쓰는 건 더더욱 안 된다
- 클릭을 끌려고 과장하거나 비틀지 않는다
- 원문의 깊이를 깎아내지 않는다. 쉽게 쓰는 것과 얕게 쓰는 것은 다르다
- 글쓴이 고유의 생각과 표현은 최대한 살린다
- 회사 비공개 정보나 내부 업무 내용이 드러나지 않게 한다

[원문 링크]
게시글만 읽어도 값이 있어야 한다. 원문을 읽어야만 핵심을 알 수 있게 쓰지 마라.
원문 링크는 본문 맨 아래에 한 줄로 자연스럽게 놓는다.

[마크다운을 쓰지 마라]
리멤버는 마크다운을 해석하지 않는다. **굵게**, ##제목, *기울임*, \`코드\`,
[링크](주소) 같은 표기는 그대로 글자로 보인다. 강조가 필요하면 문장으로 하고,
링크는 주소를 그대로 적는다. 목록이 필요하면 가운뎃점(·)으로 시작한다.${extra ? `

[이번에는]
${extra}` : ''}

[출력 형식]
아래 순서와 머리글 그대로, 다른 말 없이 한국어로 답한다. 마크다운은 쓰지 않는다.
제목과 게시글이 그대로 올라가는 부분이고, 경계선 아래 한 덩어리만 참고용이다.

제목
<제목 한 줄. 유형 표기나 설명은 붙이지 않는다>

게시글
<수정 없이 바로 올릴 수 있는 완성된 본문. 맨 아래 줄에 원문 링크>

--- 여기부터는 올리기 전 확인용입니다. 글에는 넣지 마세요 ---

공감 포인트
<리멤버 독자가 자기 일로 읽을 지점 두세 줄>
`.trim();

/** 리멤버는 한국어라 다시 만들기 지시도 기존 한국어 지시를 그대로 쓴다 */
const REMEMBER_REGENERATE_INSTRUCTIONS: Record<RegenerateMode, string> = {
  regenerate: '같은 원문을 다른 각도에서 새로 써라. 훅도 구조도 문장도 앞 결과와 겹치지 않게.',
  shorter: '게시글 본문을 600~750자로 줄여라. 문장을 압축하지 말고 덜 중요한 대목을 덜어낸다.',
  ...Object.fromEntries(TONES.map((t) => [t.key, t.instruction])),
} as Record<RegenerateMode, string>;

/**
 * 사진 카드 #2 는 장마다 그림을 새로 만든다. 그래서 글과 함께
 * "무엇을 그릴지"까지 받아야 한다 (image_prompt).
 * 스타일은 코드가 붙이므로 모델은 장면만 쓴다.
 */
const PHOTO2_PROMPT = (title: string, content: string, slideCount: number) => `
아래 글을 인스타그램 카드뉴스 ${slideCount}장으로 다시 구성하세요. 한국어로 작성합니다.

제목: ${title}

본문:
${content}

[장수 — 반드시 ${slideCount}장]
1번은 훅, 마지막은 마무리와 행동 유도. 중간은 본론입니다.
핵심을 ${slideCount}장에 나눠 담되, 장수를 채우려고 같은 말을 반복하거나
원문에 없는 내용을 만들지 마세요.

[한 장의 구성]
badge     좌상단 알약. "큰 구분 · 작은 구분" 두 토막을 가운뎃점으로 잇습니다
          최대 20자. 예) "AI TEAM ROOM · 실시간 협업", "1인 다역 · 일요일 실전"
headline  반드시 2줄. 한 줄 최대 14자. 줄바꿈은 \\n
          강조할 구간을 *별표*로 감쌉니다. 한 장에 한 군데만
          예) "복붙 지옥은 끝,\\n*AI끼리 회의실*에서 핑퐁"
body      2줄. 한 줄 최대 26자. 줄바꿈은 \\n
          헤드라인을 풀어주는 설명이지 반복이 아닙니다
image_prompt  이 장에 들어갈 그림을 영어로 묘사합니다
          글의 내용을 장면으로 바꿉니다. 추상적인 개념이 아니라 눈에 보이는 것
          스타일(3D, 색감 등)은 쓰지 마세요. 코드가 따로 붙입니다
          글자나 로고가 들어가는 장면은 묘사하지 마세요
          장마다 다른 장면이어야 합니다. 같은 구도를 반복하지 마세요
          예) "a small green mascot wearing a captain hat pointing at a laptop screen,
               four tiny colourful character figures standing on the desk below"

[series]
모든 장 아래에 깔리는 시리즈 한 줄. 최대 24자.
글의 성격을 보여주는 짧은 말입니다. 예) "메이커스노트 · AI 시대의 일하는 법"

[강조 — 중요]
- headline 에는 *별표*로 감싼 구간이 정확히 하나 있어야 합니다
- 강조는 2~6자. 그 장에서 가장 핵심이 되는 말을 고릅니다
- badge, body, series 에는 별표를 쓰지 않습니다

[글투]
- 자연스러운 한국어. 번역 말투나 과장된 수식어는 피합니다
- 마지막 장은 읽은 사람이 무엇을 하면 되는지로 닫습니다

[장마다 달라야 합니다 — 가장 중요]
${slideCount}장은 각각 다른 이야기를 합니다.
badge, headline, body, image_prompt 가 장마다 모두 달라야 합니다.
같은 문장을 다시 쓰거나, 말만 바꿔 같은 내용을 반복하면 안 됩니다.
1번을 쓰고 나서 2번을 쓸 때는 "1번에서 하지 않은 이야기가 무엇인가"를 먼저 생각하세요.

[JSON 출력 — JSON만 반환, 다른 텍스트 없이]
아래는 모양을 보여주는 예시입니다. 내용은 가져다 쓰지 말고,
반드시 위에 준 원문에서 뽑아 새로 쓰세요.
{
  "title": "전체 제목",
  "series": "시리즈 한 줄",
  "slides": [
    {
      "slide_number": 1,
      "badge": "큰 구분 · 작은 구분",
      "headline": "첫 장 훅 첫 줄\\n*강조*가 들어간 둘째 줄",
      "body": "훅을 풀어주는 설명 첫 줄\\n둘째 줄",
      "image_prompt": "a concrete scene for slide one"
    },
    {
      "slide_number": 2,
      "badge": "1번과 다른 구분 · 다른 말",
      "headline": "1번과 다른 본론\\n*다른 강조*가 들어간 줄",
      "body": "1번에서 하지 않은 이야기\\n둘째 줄",
      "image_prompt": "a different scene, not the one from slide one"
    },
    {
      "slide_number": 3,
      "badge": "또 다른 구분 · 또 다른 말",
      "headline": "마무리와 행동 유도\\n*또 다른 강조*",
      "body": "읽은 사람이 무엇을 하면 되는지\\n둘째 줄",
      "image_prompt": "a third scene, different again"
    }
  ],
  "caption": "해시태그 포함 270~330자 캡션",
  "next_story": "다음 편 예고를\\n두 줄로"
}

[next_story — 다음 편 예고]
- 뉴스레터나 연재 글은 말미에 다음 편 예고를 적어두는 경우가 많다
- 그런 예고가 본문에 있으면 요약 장에 들어갈 수 있게 2줄로 줄여라
  · 한 줄 최대 14자, 줄바꿈은 \\n 사용, 반드시 2줄
  · 가장 끌리는 단어 하나를 *별표*로 감싼다
  · 예) "다음 편엔 *AI 툴*\\n고르는 기준 5가지"
- 예고가 없으면 next_story 를 빈 문자열("")로 둔다. 지어내지 마라
`.trim();

const INSTAGRAM_PROMPT = (title: string, content: string, slideCount: number) => `
당신은 인스타그램 카드뉴스 전문 콘텐츠 기획자입니다.
아래 기사를 인스타그램 캐러셀 카드뉴스로 변환하세요. 모든 출력은 한국어로 작성합니다.

기사 제목: ${title}

기사 본문:
${content}

[슬라이드 수 - 반드시 ${slideCount}장. 더도 덜도 안 된다]
1번=cover 훅, 마지막=content 정리/CTA, 중간=content+stat 혼합.
핵심 아이디어를 ${slideCount}장에 맞춰 나눠라. 모자라면 쪼개지 말고 한 장에
담을 만큼 깊게 쓰고, 남으면 덜 중요한 것부터 버려라. 장수를 채우려고
같은 말을 다시 하거나 원문에 없는 내용을 만들지 마라.

[레이아웃 타입]
- "cover": 1번 전용. 대형 제목 중심
- "stat": 강조할 수치·통계가 있을 때 (%, 배, 분, 원 단위 등)
- "content": 나머지

[accent_color]
배경과 대비되는 포인트색. 전체 슬라이드 통일:
- 어두운 배경 → #00c896 / #f5c518 / #7ecef4 / #ff6b35
- 밝은 배경 → #1e6b4a / #1e3a5f / #7f1d1d / #4a1d96

[레이아웃별 글자 수 제한 — 카드 레이아웃 균형을 위해 반드시 준수]

cover:
  label:    최대 10자  예) "카드뉴스", "IT 트렌드"
  headline: 한 줄 최대 7자, 반드시 2줄로 구성, 줄바꿈은 \\n 사용
            강조할 단어 하나를 *별표*로 감싼다 (크게 그려짐)
            예) "AI가 바꾸는\\n*세상의 규칙*"
  body:     최대 26자 (1줄)  예) "지금 알아야 할 5가지 변화"

content:
  keyword:  최대 5자   예) "핵심", "배경", "결론", "전망"
  headline: 한 줄 최대 8자, 1~2줄. 2줄일 경우 \\n 사용
            강조할 단어 하나를 *별표*로 감싼다
            예) "왜 *지금*\\n중요한가"
  body:     한 줄 최대 20자, 2~3줄, 줄바꿈은 \\n 사용
            예) "기존 방식으로는 한계에\\n도달했다. 새로운 접근이\\n필요한 시점이다."

stat:
  stat_badge:  최대 6자   예) "STAT", "KEY", "수치"
  stat_value:  최대 5자   예) "67", "3.5", "1200"  (단위 제외 숫자만)
  stat_unit:   최대 3자   예) "%", "분", "배", "억"
  headline:    최대 24자  (수치 설명 1줄)
  source:      최대 18자  예) "McKinsey 2024"

[JSON 출력 형식 - JSON만 반환, 다른 텍스트 없이]
{
  "title": "전체 포스트 제목",
  "slides": [
    {
      "slide_number": 1,
      "layout": "cover",
      "label": "카드뉴스",
      "headline": "AI가 바꾸는\\n*세상의 규칙*",
      "body": "지금 알아야 할 5가지 변화",
      "background_color": "#f5f5f0",
      "accent_color": "#1e6b4a"
    },
    {
      "slide_number": 2,
      "layout": "stat",
      "stat_badge": "STAT",
      "stat_value": "67",
      "stat_unit": "%",
      "headline": "기업 중 AI 도입 완료 비율",
      "source": "McKinsey 2024",
      "background_color": "#0a0a0a",
      "accent_color": "#00c896"
    },
    {
      "slide_number": 3,
      "layout": "content",
      "keyword": "배경",
      "headline": "왜 *지금*\\n중요한가",
      "body": "기존 방식으로는 한계에\\n도달했다. 새로운 접근이\\n필요한 시점이다.",
      "background_color": "#1e3a5f",
      "accent_color": "#7ecef4"
    }
  ],
  "caption": "해시태그 포함 270~330자 캡션",
  "next_story": "다음 편 예고를\\n두 줄로"
}

[next_story — 다음 편 예고]
- 뉴스레터나 연재 글은 말미에 다음 편 예고를 3~4줄 적어두는 경우가 많다
- 그런 예고가 본문에 있으면 카드에 들어갈 수 있게 2줄로 줄여라
  · 한 줄 최대 13자, 줄바꿈은 \\n 사용, 반드시 2줄
  · 가장 끌리는 단어 하나를 *별표*로 감싼다
  · 예) "다음 편엔 *AI 툴*\\n고르는 기준 5가지"
- 예고가 없으면 next_story 를 빈 문자열("")로 둔다. 지어내지 마라

[강조 표시 — 중요]
- cover 와 content 의 headline 에는 *별표*로 감싼 강조 구간이 정확히 1개 있어야 한다
- 강조 구간은 2~5자. 문장에서 가장 핵심이 되는 명사나 숫자를 고른다
- 강조 구간은 더 크고 다른 색으로 그려지므로, 글자 수 제한에 포함해 세어야 한다
- body, label, keyword, source 에는 별표를 쓰지 않는다

[추가 규칙]
- 원문 문장 복사 금지 — 재구성 필수
- 빈 칸 금지. cover 에는 label·headline·body 가, content 에는 keyword·headline·body 가
  모두 있어야 한다. 하나라도 비우거나 생략하면 카드에 빈 자리가 남는다
- body 는 60자를 넘기지 않는다. 사진이 들어가는 카드에서는 글 자리가 좁다
- stat 슬라이드는 수치가 있을 때만 사용 (없으면 content로 대체)
- 마지막 슬라이드: "저장하고 나중에 다시 봐요" 류의 CTA 포함
- 캡션: 첫 문장 훅 + 인사이트 + CTA + 한글/영문 해시태그 5~7개
`.trim();


/**
 * 리멤버는 마크다운을 해석하지 않는다. 프롬프트로 막아도 새어 나오면
 * 별표가 그대로 글자로 보이므로 여기서 한 번 더 걷어낸다.
 */
function stripMarkdownStrict(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```\w*\n?/g, ''))
    .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
    .replace(/__([\s\S]*?)__/g, '$1')
    .replace(/(?<!\*)\*(\S|\S[^*\n]*?\S)\*(?!\*)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '· ')
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '$1 $2')
    .replace(/\\n/g, '\n')
    .trim();
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
    .replace(/__([\s\S]*?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\\n/g, '\n')
    .trim();
}

/** 플랫폼별 원문 링크. LinkedIn만 utm 을 붙인다 */
function withSourceLink(platform: TextPlatform, text: string, url: string): string {
  if (platform === 'linkedin') {
    const linkedinUrl = url.includes('?') ? `${url}&utm_source=linkedin` : `${url}?utm_source=linkedin`;
    return `${text}\n\n👉 ${linkedinUrl}`;
  }
  return `${text}\n\n👉 ${url}`;
}

export async function summarizeUrl(
  url: string,
  provider: Provider,
  apiKey: string,
  selectedPlatforms: Platform[],
  unsplashKey?: string,
  openaiImageKey?: string,
  youtubeKey?: string,
  cardCount?: number,
  card2Count?: number,
): Promise<SummarizeResponse> {
  const picked = (CARD_COUNTS as readonly number[]).includes(cardCount ?? 0)
    ? cardCount!
    : DEFAULT_CARD_COUNT;
  // 인스타그램 카드는 마무리 장이 늘 한 장 붙으므로 AI 에게는 하나 적게 시킨다.
  // 사진 카드는 마무리 장을 넣고 빼는 선택이라 고른 수가 그대로 본문 장수다
  const deckSlides = picked - 1;
  const photoSlides = picked;
  const deck2Slides = (CARD2_COUNTS as readonly number[]).includes(card2Count ?? 0)
    ? card2Count!
    : DEFAULT_CARD2_COUNT;

  try {
    const { title, content } = await extractContent(url, youtubeKey);
    const model = createModel(provider, apiKey);

    // 손으로 적은 제외 목록을 쓰지 않는다. 플랫폼이 늘 때마다 어긋났다
    const textPlatforms = selectedPlatforms.filter(
      (p): p is JsonPlatform => (JSON_PLATFORMS as string[]).includes(p),
    );
    const includeInstagram = selectedPlatforms.includes('instagram');
    const includeInstagramPhoto = selectedPlatforms.includes('instagramPhoto');
    const includeReddit = selectedPlatforms.includes('reddit');
    const includeRemember = selectedPlatforms.includes('remember');
    const includeClien = selectedPlatforms.includes('clien');
    const includePhoto2 = selectedPlatforms.includes('instagramPhoto2');

    // 선택된 플랫폼만 병렬 호출
    const [textResult, instaResult, instaPhotoTextResult, redditResult, rememberResult,
      clienResult, photo2Result] = await Promise.allSettled([
      textPlatforms.length > 0
        ? generateText({ model, prompt: SUMMARY_PROMPT(title, content, textPlatforms) })
        : Promise.resolve(null),
      includeInstagram
        ? generateText({ model, prompt: INSTAGRAM_PROMPT(title, content, deckSlides) })
        : Promise.resolve(null),
      includeInstagramPhoto
        ? generateText({ model, prompt: INSTAGRAM_PROMPT(title, content, photoSlides) })
        : Promise.resolve(null),
      includeReddit
        ? generateText({ model, prompt: REDDIT_PROMPT(title, content, url) })
        : Promise.resolve(null),
      includeRemember
        ? generateText({ model, prompt: REMEMBER_PROMPT(title, content, url) })
        : Promise.resolve(null),
      includeClien
        ? generateText({ model, prompt: CLIEN_PROMPT(title, content, url) })
        : Promise.resolve(null),
      includePhoto2
        ? generateText({ model, prompt: PHOTO2_PROMPT(title, content, deck2Slides) })
        : Promise.resolve(null),
    ]);

    const summaries: Partial<PlatformSummaries> = {};

    // 텍스트 플랫폼 파싱
    if (textPlatforms.length > 0) {
      if (textResult.status === 'rejected') throw textResult.reason;
      const result = textResult.value;
      if (!result) throw new Error('AI 응답이 없습니다. 다시 시도해주세요.');

      const parsed = parseJsonBlock<Partial<PlatformSummaries>>(result.text);
      if (!parsed) throw new Error('AI 응답을 파싱할 수 없습니다. 다시 시도해주세요.');

      for (const key of textPlatforms) {
        if (typeof parsed[key] !== 'string') {
          throw new Error('AI가 올바른 형식으로 응답하지 않았습니다. 다시 시도해주세요.');
        }
        // 긱뉴스만 마크다운을 렌더링한다 (CommonMark). 나머지는 글자로 보인다
        summaries[key] = key === 'geekNews'
          ? parsed[key]!.replace(/\\n/g, '\n').trim()
          : stripMarkdown(parsed[key]!);
      }

      // 길이 초과 시 문장 단위로 잘라내기.
      // 뒤에 붙는 링크 자리를 미리 빼둬야 최종 결과가 상한을 넘지 않는다
      for (const key of textPlatforms) {
        const budget = PLATFORM_LIMITS[key] - linkCost(key, url);
        summaries[key] = truncateForPlatform(key, summaries[key]!, budget);
      }

      // 원문 링크 추가
      for (const key of textPlatforms) {
        summaries[key] = withSourceLink(key, summaries[key]!, url);
      }
    }

    // Reddit — 영문 구조 출력이라 마크다운을 지우거나 문장 단위로 자르면 망가진다.
    // 링크도 프롬프트가 알아서 고르므로 뒤에 붙이지 않는다
    if (includeReddit) {
      if (redditResult.status === 'rejected') {
        if (textPlatforms.length === 0 && !includeInstagram && !includeInstagramPhoto) {
          throw redditResult.reason;
        }
      } else if (redditResult.value) {
        const text = redditResult.value.text.trim();
        if (text) summaries.reddit = text;
      }
    }

    // 리멤버 — 구조가 있는 한국어 출력이라 자르거나 링크를 덧붙이지 않는다.
    // 원문 링크는 프롬프트가 본문 안에 넣는다
    if (includeRemember) {
      if (rememberResult.status === 'rejected') {
        if (textPlatforms.length === 0 && !includeInstagram && !includeInstagramPhoto && !includeReddit) {
          throw rememberResult.reason;
        }
      } else if (rememberResult.value) {
        const text = stripMarkdownStrict(rememberResult.value.text);
        if (text) summaries.remember = text;
      }
    }

    // 클리앙 — 리멤버와 같은 이유로 자르거나 링크를 덧붙이지 않는다
    if (includeClien) {
      if (clienResult.status === 'rejected') {
        if (textPlatforms.length === 0 && !includeInstagram && !includeInstagramPhoto
          && !includeReddit && !includeRemember) {
          throw clienResult.reason;
        }
      } else if (clienResult.value) {
        const text = stripMarkdownStrict(clienResult.value.text);
        if (text) summaries.clien = text;
      }
    }

    // Instagram 파싱
    let instagramPost: InstagramPost | null = null;
    if (includeInstagram) {
      if (instaResult.status === 'rejected') {
        // Instagram만 선택한 경우 에러 전파
        if (textPlatforms.length === 0) throw instaResult.reason;
        // 텍스트 성공 + Instagram 실패 → 텍스트 결과만 반환
      } else if (instaResult.status === 'fulfilled' && instaResult.value) {
        try {
          const parsed = parseJsonBlock<InstagramPost>(instaResult.value.text);
          if (parsed) {
            if (parsed.slides && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
              instagramPost = parsed;
            }
          }
        } catch {
          // 파싱 실패 시 null 유지
        }
      }
    }

    // Instagram Photo 파싱 + 이미지 매칭
    let instagramPhotoPost: InstagramPhotoPost | null = null;
    if (includeInstagramPhoto) {
      if (instaPhotoTextResult.status === 'rejected') {
        if (textPlatforms.length === 0 && !includeInstagram) throw instaPhotoTextResult.reason;
      } else if (instaPhotoTextResult.status === 'fulfilled' && instaPhotoTextResult.value) {
        try {
          const parsed = parseJsonBlock<InstagramPost>(instaPhotoTextResult.value.text);
          if (parsed) {
            if (parsed.slides && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
              // 원문 기사 이미지는 쓰지 않는다 — image-sources 의 주석 참고
              const imageUrls = await assignImagesToSlides(
                parsed.slides,
                unsplashKey,
                openaiImageKey,
              );
              const photoSlides: InstagramPhotoSlide[] = parsed.slides.map((slide, i) => ({
                ...slide,
                image_url: imageUrls[i] || '',
              }));
              instagramPhotoPost = {
                title: parsed.title,
                slides: photoSlides,
                caption: parsed.caption,
                // 마지막 장의 다음 편 예고. 여기서 빠뜨리면 카드에 영영 안 들어간다
                next_story: parsed.next_story,
              };
            }
          }
        } catch {
          // 파싱 실패 시 null 유지
        }
      }
    }

    // 사진 카드 #2 — 글만 만들어 돌려준다.
    // 그림까지 여기서 그리면 한 호출이 몇 분으로 늘어나고, 한 장이라도
    // 어긋나면 묶음 전체가 사라진다. 그림은 화면이 받은 뒤에 한 장씩 채운다
    let instagramPhoto2Post: InstagramPhoto2Post | null = null;
    let photo2Error: string | undefined;
    if (includePhoto2) {
      if (photo2Result.status === 'rejected') {
        photo2Error = photo2Result.reason instanceof Error
          ? photo2Result.reason.message
          : '카드를 만들지 못했습니다';
      } else if (!photo2Result.value) {
        photo2Error = 'AI가 빈 응답을 반환했습니다';
      } else {
        const parsed = parsePhoto2(photo2Result.value.text, deck2Slides);
        if ('error' in parsed) photo2Error = parsed.error;
        else instagramPhoto2Post = parsed.post;
      }
    }

    return {
      summaries, instagramPost, instagramPhotoPost, instagramPhoto2Post, photo2Error,
      source: { title, content },
    };
  } catch (err: unknown) {
    const FALLBACK = '알 수 없는 오류가 발생했습니다. 다시 시도해주세요.';
    let message = FALLBACK;
    if (err instanceof Error) {
      const raw = err.message || '';
      // API 인증 오류 감지 (401, authentication, invalid key 등)
      if (/401|authentication|invalid.*key|api.?key|unauthorized/i.test(raw)) {
        message = 'API 키가 올바르지 않습니다. 키를 확인하고 다시 시도해주세요.';
      } else {
        message = raw || FALLBACK;
      }
    } else if (typeof err === 'string') {
      message = err || FALLBACK;
    } else {
      try {
        message = JSON.stringify(err) || FALLBACK;
      } catch {
        message = FALLBACK;
      }
    }
    return { error: message };
  }
}

const REGENERATE_INSTRUCTIONS: Record<RegenerateMode, string> = {
  regenerate: '같은 내용을 다른 각도에서 새로 써줘. 앞선 결과와 문장 구성이 겹치지 않게.',
  shorter: '핵심만 남기고 눈에 띄게 짧게 줄여줘. 문장 수를 줄이되 문장은 끝맺어야 해.',
  ...Object.fromEntries(TONES.map((t) => [t.key, t.instruction])),
} as Record<RegenerateMode, string>;

export interface RegenerateResponse {
  text?: string;
  error?: string;
}

/**
 * 카드 하나만 다시 만든다.
 * 원문(title/content)은 클라이언트가 첫 생성 때 받아 들고 있으므로 재크롤링하지 않는다.
 */
export async function regenerateSummary(
  platform: TextPlatform,
  mode: RegenerateMode,
  source: { title: string; content: string },
  url: string,
  provider: Provider,
  apiKey: string,
): Promise<RegenerateResponse> {
  try {
    const model = createModel(provider, apiKey);

    if (platform === 'reddit') {
      const extra = REDDIT_REGENERATE_INSTRUCTIONS[mode];
      if (!extra) return { error: '알 수 없는 요청입니다.' };
      const result = await generateText({
        model,
        prompt: REDDIT_PROMPT(source.title, source.content, url, extra),
      });
      const text = result.text.trim();
      if (!text) return { error: 'AI가 빈 응답을 반환했습니다. 다시 시도해주세요.' };
      return { text };
    }

    if (platform === 'remember') {
      const extra = REMEMBER_REGENERATE_INSTRUCTIONS[mode];
      if (!extra) return { error: '알 수 없는 요청입니다.' };
      const result = await generateText({
        model,
        prompt: REMEMBER_PROMPT(source.title, source.content, url, extra),
      });
      const text = stripMarkdownStrict(result.text);
      if (!text) return { error: 'AI가 빈 응답을 반환했습니다. 다시 시도해주세요.' };
      return { text };
    }

    if (platform === 'clien') {
      const extra = CLIEN_REGENERATE_INSTRUCTIONS[mode];
      if (!extra) return { error: '알 수 없는 요청입니다.' };
      const result = await generateText({
        model,
        prompt: CLIEN_PROMPT(source.title, source.content, url, extra),
      });
      const text = stripMarkdownStrict(result.text);
      if (!text) return { error: 'AI가 빈 응답을 반환했습니다. 다시 시도해주세요.' };
      return { text };
    }

    const modifier = REGENERATE_INSTRUCTIONS[mode];
    if (!modifier) return { error: '알 수 없는 요청입니다.' };

    const budget = PLATFORM_LIMITS[platform] - linkCost(platform, url);

    const prompt = `
다음 글을 한국어로 다시 요약해줘.

제목: ${source.title}

본문:
${source.content}

요건:
${PLATFORM_INSTRUCTIONS[platform].replace(/^- \w+: /, '')}

추가 지시: ${modifier}

한국어 맞춤법과 띄어쓰기를 지켜줘. 줄바꿈이 필요하면 실제 줄바꿈을 써.
원문 링크는 넣지 마. 자동으로 붙는다.

요약문만 출력해. 다른 설명이나 따옴표 없이.
`.trim();

    const result = await generateText({ model, prompt });

    let text = platform === 'geekNews'
      ? result.text.replace(/\\n/g, '\n').trim()
      : stripMarkdown(result.text);
    if (!text) return { error: 'AI가 빈 응답을 반환했습니다. 다시 시도해주세요.' };
    text = truncateForPlatform(platform, text, budget);

    return { text: withSourceLink(platform, text, url) };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : '';
    if (/401|authentication|invalid.*key|api.?key|unauthorized/i.test(raw)) {
      return { error: 'API 키가 올바르지 않습니다. 키를 확인하고 다시 시도해주세요.' };
    }
    return { error: raw || '다시 만드는 중 오류가 발생했습니다.' };
  }
}

/* ─── 카드 묶음 다시 만들기 ─── */

export interface InstagramRegenerateResponse {
  post?: InstagramPost;
  photoPost?: InstagramPhotoPost;
  error?: string;
}

/**
 * 카드 묶음을 장수를 정해 다시 만든다. 원문은 첫 생성 때 받아둔 걸 재사용한다.
 *
 * 인스타그램 카드에서 cardCount 는 화면에 보이는 총 장수다. 마무리 장이 늘
 * 한 장 붙으므로 AI 에게는 하나 적게 시킨다. 사진 카드는 마무리 장을 넣고
 * 빼는 선택이라 고른 수가 그대로 본문 장수다.
 */
export async function regenerateInstagramPost(
  kind: 'instagram' | 'instagramPhoto',
  source: SourceDoc,
  cardCount: number,
  provider: Provider,
  apiKey: string,
  unsplashKey?: string,
  openaiImageKey?: string,
): Promise<InstagramRegenerateResponse> {
  const total = (CARD_COUNTS as readonly number[]).includes(cardCount)
    ? cardCount
    : DEFAULT_CARD_COUNT;

  try {
    const model = createModel(provider, apiKey);
    const result = await generateText({
      model,
      prompt: INSTAGRAM_PROMPT(
        source.title, source.content, kind === 'instagramPhoto' ? total : total - 1,
      ),
    });

    const parsed = parseJsonBlock<InstagramPost>(result.text);
    if (!parsed) return { error: 'AI 응답을 읽지 못했습니다. 다시 시도해주세요.' };
    if (!Array.isArray(parsed.slides) || parsed.slides.length === 0) {
      return { error: 'AI가 카드를 만들지 못했습니다. 다시 시도해주세요.' };
    }

    // 요청한 장수를 넘기면 잘라낸다. 모자란 건 손댈 수 없다
    const slides = parsed.slides.slice(0, total - 1);

    if (kind === 'instagram') {
      return { post: { ...parsed, slides } };
    }

    const imageUrls = await assignImagesToSlides(slides, unsplashKey, openaiImageKey);
    return {
      photoPost: {
        title: parsed.title,
        caption: parsed.caption,
        next_story: parsed.next_story,
        slides: slides.map((slide, i) => ({ ...slide, image_url: imageUrls[i] || '' })),
      },
    };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : '';
    if (/401|authentication|invalid.*key|api.?key|unauthorized/i.test(raw)) {
      return { error: 'API 키가 올바르지 않습니다. 키를 확인하고 다시 시도해주세요.' };
    }
    return { error: raw || '다시 만드는 중 오류가 발생했습니다.' };
  }
}

/**
 * #2 응답을 읽는다. 실패하면 왜 실패했는지 돌려준다 —
 * 조용히 null 로 두면 화면에는 아무 일도 안 일어난 것처럼 보인다.
 */
function parsePhoto2(
  raw: string,
  slideCount: number,
): { post: InstagramPhoto2Post } | { error: string } {
  const parsed = parseJsonBlock<InstagramPhoto2Post>(raw);
  if (!parsed) return { error: 'AI 응답을 읽지 못했습니다. 다시 시도해주세요' };

  if (!Array.isArray(parsed.slides) || parsed.slides.length === 0) {
    return { error: 'AI가 카드를 만들지 못했습니다. 다시 시도해주세요' };
  }

  // 같은 장을 여러 번 내놓는 일이 있다. 조용히 넘기면 왜 다 똑같은지 알 길이 없다
  const heads = parsed.slides.map((s) => (s.headline || '').trim());
  if (heads.length > 1 && new Set(heads).size === 1) {
    return { error: '모든 장의 내용이 같게 나왔습니다. 다시 생성을 눌러주세요' };
  }

  return {
    post: {
      ...parsed,
      series: parsed.series || '',
      caption: parsed.caption || '',
      next_story: parsed.next_story || '',
      slides: parsed.slides.slice(0, slideCount).map((s, i) => ({
        ...s,
        slide_number: i + 1,
        image_url: '',
      })),
    },
  };
}

/** 사진 카드 #2 를 장수를 정해 다시 만든다 */
export async function regeneratePhoto2Post(
  source: SourceDoc,
  cardCount: number,
  provider: Provider,
  apiKey: string,
): Promise<{ post?: InstagramPhoto2Post; error?: string }> {
  const total = (CARD2_COUNTS as readonly number[]).includes(cardCount)
    ? cardCount
    : DEFAULT_CARD2_COUNT;

  try {
    const model = createModel(provider, apiKey);
    const result = await generateText({
      model,
      prompt: PHOTO2_PROMPT(source.title, source.content, total),
    });

    const parsed = parsePhoto2(result.text, total);
    return 'error' in parsed ? { error: parsed.error } : { post: parsed.post };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : '';
    if (/401|authentication|invalid.*key|api.?key|unauthorized/i.test(raw)) {
      return { error: 'API 키가 올바르지 않습니다. 키를 확인하고 다시 시도해주세요.' };
    }
    return { error: raw || '다시 만드는 중 오류가 발생했습니다.' };
  }
}
