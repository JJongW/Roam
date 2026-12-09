import type { Metadata } from "next";
import Link from "next/link";
import { Section, LegalFooter } from "@/components/legal/prose";
import { LEGAL_LINKS } from "@/lib/legal";

/**
 * 고객 지원 — App Store 제출용 지원 URL(2026-12-11 iOS 출시).
 *
 * 개인정보처리방침(`/privacy`), 약관(`/terms`)과 같은 조판을 쓴다(`components/legal/prose`).
 * **로그인 없이** 열려야 한다(`src/proxy.ts`의 PUBLIC_PATHS). App Review 심사관은 계정 없이 이 URL을 연다.
 *
 * 답은 실제 앱 동작으로 확인한 것만 쓴다(근거는 Roam-ios 코드).
 * - 로그인 없이 지도: 브랜드 규칙 §4, `V1Copy.Label.browseWithoutLogin`.
 * - 기록 저장: `Core/Notes/DeviceNote.swift`(기기 먼저, 로그인 뒤 계정으로 올림, 로그아웃해도 기기 기록 유지).
 * - 계정 삭제: `Features/Settings/SettingsScreens.swift`(마이페이지 → 설정 → 맨 아래 "계정"의 "계정 삭제", 로그인했을 때만),
 *   `V1Session.deleteAccount`(서버 삭제 뒤 이 휴대폰 기록도 지움).
 * 앱 동작이 바뀌면 이 페이지도 같이 고친다.
 */

const CONTACT_EMAIL = "roam.ai.kr@gmail.com";

export const metadata: Metadata = {
  // absolute — 루트 레이아웃의 "%s · Roam" 템플릿을 우회한다.
  title: { absolute: "고객 지원 | Roam" },
  description:
    "Roam 이용 중 궁금한 점과 문의 방법, 로그인, 기록 저장, 계정 삭제 안내예요.",
  alternates: { canonical: "/support" },
  robots: { index: true, follow: true },
  openGraph: {
    title: "고객 지원 | Roam",
    description:
      "Roam 이용 중 궁금한 점과 문의 방법, 로그인, 기록 저장, 계정 삭제 안내예요.",
    url: "/support",
    type: "article",
  },
};

function Question({ children }: { children: React.ReactNode }) {
  return <p className="pt-2 font-semibold text-foreground">{children}</p>;
}

function InlineLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="font-medium text-primary underline underline-offset-2"
    >
      {children}
    </Link>
  );
}

export default function SupportPage() {
  return (
    <div className="min-h-dvh bg-background">
      <main id="main" className="mx-auto max-w-3xl px-5 py-12 sm:px-6 sm:py-16">
        <header className="mb-10 border-b border-border pb-8">
          <Link
            href="/"
            className="text-sm font-semibold text-muted-foreground hover:text-foreground"
          >
            ← Roam
          </Link>
          <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
            고객 지원
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Roam을 쓰다가 궁금한 점이나 불편한 점이 생기면 알려 주세요.
          </p>
        </header>

        <div className="space-y-10">
          <Section no="1" title="Roam은">
            <p>
              Roam은 박람회와 페어에서 관심 가는 부스를 찾고, 행사장에서 그
              부스까지 찾아가도록 돕는 서비스예요.
            </p>
          </Section>

          <Section no="2" title="문의하기">
            <p>
              궁금한 점, 오류, 계정과 기록에 관한 요청은 메일로 보내 주세요.
            </p>
            <p className="font-semibold text-foreground">
              이메일:{" "}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="text-primary underline underline-offset-2"
              >
                {CONTACT_EMAIL}
              </a>
            </p>
            <p>
              쓰시는 기기와 앱 버전을 함께 적어 주시면 확인이 빨라요. 앱 버전은
              iOS 앱 설정 화면의 &ldquo;버전&rdquo; 줄에서 볼 수 있어요.
            </p>
          </Section>

          <Section no="3" title="자주 묻는 것">
            <Question>로그인하지 않아도 쓸 수 있나요?</Question>
            <p>
              네. iOS 앱에서는 로그인하지 않아도 박람회 지도를 둘러볼 수 있어요.
              남긴 기록을 계정에도 저장하고 싶을 때 로그인하시면 돼요.
            </p>

            <Question>하트와 다녀온 기록은 어디에 남나요?</Question>
            <p>
              iOS 앱에서 남긴 하트, 다녀온 기록, 평가, 메모는 먼저 쓰시는 휴대폰에
              남아요. 로그인하면 계정에도 올라가요. 로그아웃해도 휴대폰에 남은
              기록은 지워지지 않아요.
            </p>

            <Question>계정은 어떻게 지우나요?</Question>
            <p>
              iOS 앱 마이페이지에서 설정을 열고, 맨 아래 &ldquo;계정&rdquo;에 있는
              &ldquo;계정 삭제&rdquo;를 누르면 돼요. 이 줄은 로그인했을 때만
              보여요.
            </p>
            <p>
              계정을 지우면 계정에 남은 하트, 다녀온 기록, 평가, 메모가 바로
              지워지고, 쓰시는 휴대폰에 남은 기록도 함께 지워져요. 되돌릴 수 없으니
              필요하면 같은 화면의 &ldquo;기록 내보내기&rdquo;로 먼저 받아 두세요.
            </p>
            <p>
              앱에서 지우기 어려우시면 {CONTACT_EMAIL}로 요청해 주세요. 본인
              확인 뒤 계정에 남은 기록을 지워 드려요.
            </p>

            <Question>개인정보 처리방침과 이용약관은 어디서 보나요?</Question>
            <p>
              <InlineLink href={LEGAL_LINKS.privacy}>개인정보 처리방침</InlineLink>
              과{" "}
              <InlineLink href={LEGAL_LINKS.terms}>이용약관</InlineLink>
              에서 볼 수 있어요. iOS 앱 설정 화면의 &ldquo;정보&rdquo;에서도 열 수
              있어요.
            </p>
          </Section>
        </div>

        <LegalFooter />
      </main>
    </div>
  );
}
