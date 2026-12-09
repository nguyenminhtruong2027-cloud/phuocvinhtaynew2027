import { redirect } from 'next/navigation';

export default function SecurityPage() {
  redirect('/shift-handover?tab=security');
}
