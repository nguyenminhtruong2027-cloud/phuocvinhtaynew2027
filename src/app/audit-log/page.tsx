import { redirect } from 'next/navigation';

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams?: Promise<{ search?: string }>;
}) {
  const sp = searchParams ? await searchParams : undefined;
  const q = sp?.search ? `&search=${encodeURIComponent(sp.search)}` : '';
  redirect(`/user-management?tab=audit${q}`);
}
