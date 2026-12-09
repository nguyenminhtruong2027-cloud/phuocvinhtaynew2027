import { redirect } from 'next/navigation';

export default function MaintenancePage() {
  redirect('/facilities?tab=maintenance');
}
