import "./globals.css";

export const metadata = { title: "d'Alba US · TikTok 영상 성과", robots: { index: false, follow: false } };

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
