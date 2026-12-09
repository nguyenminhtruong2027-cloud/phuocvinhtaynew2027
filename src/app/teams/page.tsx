import { redirect } from 'next/navigation';

export default function TeamsPage() {
  redirect('/worker-management?tab=teams');
}
