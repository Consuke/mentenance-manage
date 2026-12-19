import Link from "next/link";

export default function NotFound() {
  return (
    <div className="screen">
      <div className="center-page">
        <h1>ページが見つかりません</h1>
        <Link href="/" className="google-btn">
          ホームへ
        </Link>
      </div>
    </div>
  );
}
