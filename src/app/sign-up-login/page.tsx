'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';

function LegacySignUpLoginRedirectInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const qs = searchParams.toString();
    router.replace(qs ? `/login?${qs}` : '/login');
  }, [router, searchParams]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-background text-muted-foreground">
      <Loader2 size={22} className="animate-spin text-primary" />
      <p className="text-xs font-medium">Đang chuyển tới trang đăng nhập...</p>
    </div>
  );
}

export default function SignUpLoginRedirectPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground">
          <Loader2 size={22} className="animate-spin text-primary" />
        </div>
      }
    >
      <LegacySignUpLoginRedirectInner />
    </Suspense>
  );
}