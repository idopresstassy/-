import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { loginLink, loginReturn } from "@/lib/authNavigation";

const callback = "https://flefuzscqoqhzuwhtkqx.supabase.co/auth/v1/callback";
const shopClient = import.meta.env.VITE_SOYOUHIM_CLIENT_ID;

function finish(destination: string) {
  const url = new URL(destination);
  if (url.origin + url.pathname !== callback || url.username || url.password || url.hash)
    throw new Error("Unexpected callback");
  window.location.replace(url.href);
}

export default function ShopConsent() {
  const path = loginReturn(location.pathname + location.search);
  const id = new URLSearchParams(path.split("?")[1]).get("authorization_id");
  const [email, setEmail] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const owner = useRef("");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!id || !shopClient || window.self !== window.top) throw new Error();
      const session = await supabase.auth.getSession();
      if (!active) return;
      if (session.error) throw session.error;
      if (!session.data.session) {
        window.location.replace(loginLink(path));
        return;
      }
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (!active) return;
      if (error || !data) throw new Error();
      if ("redirect_url" in data) return finish(data.redirect_url);
      if (data.client.id !== shopClient || data.redirect_uri !== callback ||
          data.user.id !== session.data.session.user.id || !data.user.email ||
          !data.scope.split(" ").every(s => ["openid", "profile", "email"].includes(s)))
        throw new Error();
      owner.current = data.user.id;
      setEmail(data.user.email);
    }
    load().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [id, path]);

  async function decide(allow: boolean) {
    if (!id || locked.current || !owner.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const current = await supabase.auth.getUser();
      if (current.error || current.data.user?.id !== owner.current) throw new Error();
      const oauth = supabase.auth.oauth;
      const options = { skipBrowserRedirect: true };
      const result = allow ? await oauth.approveAuthorization(id, options)
                           : await oauth.denyAuthorization(id, options);
      if (result.error || !result.data) throw new Error();
      finish(result.data.redirect_url);
    } catch {
      setFailed(true);
    }
  }

  return <main className="mx-auto max-w-md px-6 py-16 leading-relaxed">
    <p className="text-sm font-semibold text-emerald-800">명작무료책방 · 갖고 싶은 작은 행복</p>
    <h1 className="my-5 text-2xl font-bold">책방 계정으로 쇼핑몰에 로그인</h1>
    {failed ? <p role="alert">연결할 수 없습니다. 쇼핑몰에서 로그인을 다시 시작해 주세요.</p>
      : !email ? <p role="status">로그인 요청을 확인하고 있습니다.</p>
      : <>
        <p className="break-all font-bold">{email}</p>
        <p className="my-4">쇼핑몰에 계정 식별자, 이메일 주소와 기본 프로필을 제공하는 데 동의하시나요?</p>
        <div className="flex gap-3">
          <button disabled={busy} className="min-h-12 rounded-xl border px-4" onClick={() => decide(false)}>취소</button>
          <button disabled={busy} className="min-h-12 flex-1 rounded-xl bg-emerald-900 text-white" onClick={() => decide(true)}>동의하고 계속</button>
        </div>
      </>}
    <a className="mt-8 inline-block underline" href="/">책방으로 돌아가기</a>
  </main>;
}
