import { redirect } from 'next/navigation';

export default function BatchAssignPage() {
  redirect('/bed-management?tab=batch');
}
