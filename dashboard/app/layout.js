import "./globals.css";
import Shell from "./nav";

export const metadata = { title: "콘텐츠 데이터 - dalruva", robots: { index: false, follow: false } };

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body>
        <Shell>{children}</Shell>
        {/* d'Alba 공용 상단 메뉴 (dalba-hub) — 다른 툴로 왔다갔다 */}
        <script src="https://dalba-hub.vercel.app/nav.js" defer></script>
      </body>
    </html>
  );
}
