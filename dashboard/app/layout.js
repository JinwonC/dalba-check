import "./globals.css";
import Shell from "./nav";

export const metadata = { title: "d'Alba US · TikTok 영상 성과", robots: { index: false, follow: false } };

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body><Shell>{children}</Shell></body>
    </html>
  );
}
