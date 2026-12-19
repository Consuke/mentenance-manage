"use client";

import { useState } from "react";
import { signInWithGoogle } from "../../client/auth";

export default function LoginPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="screen">
      <div className="center-page">
        <div>
          <p className="lead">住まいのメンテ</p>
          <h1>「あれいつやったっけ」を、家族で残しておけるアプリ</h1>
        </div>
        <ul className="bullets">
          <li>フィルター掃除や交換の時期を、期限が近い順に並べます</li>
          <li>家族と共有するものと、自分だけのものを分けて管理できます</li>
          <li>電波がなくても記録でき、つながったときに同期します</li>
        </ul>
        <div className="stack">
          <button
            type="button"
            className="google-btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await signInWithGoogle("/");
              } catch {
                setError("ログインを始められませんでした。インターネットにつながっているか確かめてください。");
                setBusy(false);
              }
            }}
          >
            <span aria-hidden="true" className="g-mark">
              G
            </span>
            Googleアカウントでログイン
          </button>
          {error && <p className="error-text">{error}</p>}
        </div>
        <p className="fine">使うのは名前・メールアドレス・プロフィール画像だけです。</p>
      </div>
    </div>
  );
}
