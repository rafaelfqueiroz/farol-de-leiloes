import NotificationPreferencesPage from '@/app/components/notifications/NotificationPreferencesPage';

// SPEC-008 BR-008-02: the notification preferences of the signed-in account, under the
// authentication guard of the group (it is the page the reminders texts link to).
export default function Page() {
  return <NotificationPreferencesPage />;
}
