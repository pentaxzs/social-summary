import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import { IBM_Plex_Sans } from 'next/font/google';
import { euljiro, hanna, pretendardBold, pretendardMedium } from '@/lib/fonts';
import './globals.css';

const ibmPlex = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-sans' });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 확대를 막지 않는다. iOS 가 입력 포커스에서 자동 확대하는 건 폰트가 16px
  // 미만일 때뿐이고, 이 앱의 입력은 전부 16px 이상이라 이미 해결돼 있다.
  // 잠가두면 글씨가 작다고 느낀 사람이 손가락으로 키울 방법이 사라진다.
};

export const metadata: Metadata = {
  title: 'Social Summary',
  description: 'URL을 입력하면 SNS 플랫폼별 요약문을 자동 생성합니다',
  manifest: '/manifest.json',
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      {/* Clarity — 쓰임새 통계. 입력란은 Clarity 가 전부 가리므로 키가 녹화에 남지 않는다 */}
      {/* 개발 서버에서 올라오는 세션은 통계가 아니라 잡음이다. 주소가 로컬이면 켜지 않는다.
          환경 변수 대신 주소로 판단해서 설정 없이도 늘 맞는다.
          id 를 clarity 로 두면 안 된다. HTML 은 id 를 전역 변수로 만들어서
          window.clarity 가 이 script 요소가 되고, 스니펫의 c[a] || ... 가
          그걸 그대로 써버려 큐 함수가 만들어지지 않는다 (이벤트가 전부 버려진다) */}
      <Script id="clarity-init" strategy="afterInteractive">
        {`if (!/^(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[?::1\\]?)$/.test(location.hostname)) {
          (function(c,l,a,r,i,t,y){
            c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
            t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
            y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
          })(window, document, "clarity", "script", "zziisaby80");
        }`}
      </Script>
      <body className={`${ibmPlex.variable} ${euljiro.variable} ${hanna.variable} ${pretendardBold.variable} ${pretendardMedium.variable} font-[family-name:var(--font-sans)] min-h-screen bg-[var(--paper)]`}>{children}</body>
    </html>
  );
}
