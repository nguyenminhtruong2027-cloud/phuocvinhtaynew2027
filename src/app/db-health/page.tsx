import { redirect } from 'next/navigation';

export default function DbHealthPage() {
  redirect('/user-management?tab=db-health');
}
