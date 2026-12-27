/**
 * Microsoft Clarity 로 쓰임새만 남긴다.
 *
 * 보내는 것: 어떤 플랫폼을 골랐는지, 어떤 버튼을 눌렀는지, 성공했는지.
 * 보내지 않는 것: 요약할 주소, API 키, 만들어진 글. 전부 사용자 것이고
 * 통계를 보는 데 하나도 필요하지 않다.
 *
 * 입력란은 Clarity 가 모든 모드에서 가리고 끌 수도 없으므로 (문서 명시),
 * 세션 녹화에 키가 찍힐 일은 없다. 그래도 우리가 손으로 보내지는 않는다.
 */

type ClarityFn = (...args: unknown[]) => void;

declare global {
  interface Window {
    clarity?: ClarityFn;
  }
}

/** 눌렀다/일어났다 */
export function track(name: string): void {
  try {
    window.clarity?.('event', name);
  } catch {
    /* 차단돼 있어도 앱은 그대로 돌아간다 */
  }
}

/** 이 세션이 어떤 성격이었는지 (필터용) */
export function tag(key: string, value: string | string[]): void {
  try {
    window.clarity?.('set', key, value);
  } catch {
    /* 위와 같다 */
  }
}
