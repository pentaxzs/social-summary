'use client';

/**
 * 사진 카드의 마무리 두 장을 넣을지 고른다.
 *
 * 둘 다 본문이 아니라 덧붙이는 장이라 한 줄에 같이 둔다.
 * 만들기 전 화면과 결과 카드 양쪽이 같은 줄을 쓴다 — 고른 값은
 * localStorage 에 남고, 페이지가 들고 있다가 카드로 내려준다.
 */
export function ClosingSlidesPicker({
  recap, follow, onRecap, onFollow, hint,
}: {
  recap: boolean;
  follow: boolean;
  onRecap: (on: boolean) => void;
  onFollow: (on: boolean) => void;
  /** 오른쪽에 붙는 한 줄 설명. 없으면 체크 두 개만 보인다 */
  hint?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[var(--soft)]">
      <Check label="요약 장 넣기" checked={recap} onChange={onRecap} />
      <Check label="팔로우 장 넣기" checked={follow} onChange={onFollow} />
      {hint && <span className="text-[var(--faint)]">{hint}</span>}
    </div>
  );
}

function Check({
  label, checked, onChange,
}: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-3.5 h-3.5 accent-[var(--ink)]"
      />
      {label}
    </label>
  );
}
