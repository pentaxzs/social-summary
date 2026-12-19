import { PLATFORM_META, Platform } from '@/lib/types';

/**
 * 기다리는 동안 보여줄 한 줄. 카드 묶음은 글 카드보다 오래 걸리고,
 * 사진 카드 #2 는 글이 먼저 나온 뒤 그림이 채워져서 안내가 아예 다르다.
 */
const WAIT_NOTE: Partial<Record<Platform, string>> = {
  instagram: '카드를 여러 장 만듭니다. 보통 20~40초',
  instagramPhoto: '카드와 사진을 함께 찾습니다. 보통 30초~1분',
  instagramPhoto2: '글이 먼저 나오고, 그림은 그 뒤에 한 장씩 채워집니다',
};

/** 아직 도착하지 않은 카드. 결과와 같은 모양이라 자리가 튀지 않는다 */
export function SummarySkeleton({ platform }: { platform: Platform }) {
  const meta = PLATFORM_META[platform];

  return (
    <div className="pb-5 border-b border-[var(--hair)]">
      <div className="flex items-baseline gap-2.5 mb-3">
        <span className="text-[11px] font-extrabold uppercase tracking-[0.2em] shrink-0" style={{ color: meta.color }}>
          {meta.no} · {meta.label}
        </span>
        <span className="flex-1 h-0.5 opacity-30 min-w-4" style={{ background: meta.color }} />
        <span className="np-label shrink-0">생성 중</span>
      </div>

      <div className="pl-3.5 border-l-[3px]" style={{ borderColor: meta.color }}>
        {['100%', '92%', '64%'].map((w) => (
          <div key={w} className="h-2.5 mb-2.5 np-pulse" style={{ width: w, background: 'var(--skeleton)' }} />
        ))}
        <p className="np-label mt-3">{WAIT_NOTE[platform] ?? '보통 10~20초 걸립니다'}</p>
      </div>
    </div>
  );
}
