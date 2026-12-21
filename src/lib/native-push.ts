import { Capacitor } from '@capacitor/core';
import { PushNotifications, type Channel } from '@capacitor/push-notifications';
import { toast } from 'sonner';

const FCM_TOKEN_STORAGE_KEY = 'fastesthr_fcm_token';

const ANDROID_CHANNELS: Channel[] = [
  {
    id: 'attendance_reminders',
    name: 'Attendance & Shift Reminders',
    description: 'Clock-in/out reminders and shift notifications',
    importance: 4,
    visibility: 1,
    vibration: true,
  },
  {
    id: 'approvals',
    name: 'Leave & HR Approvals',
    description: 'Leave requests, attendance regularizations, and expense updates',
    importance: 4,
    visibility: 1,
    vibration: true,
  },
  {
    id: 'chats',
    name: 'Team Chats',
    description: 'Direct and group messages from colleagues',
    importance: 4,
    visibility: 0,
    vibration: true,
  },
  {
    id: 'payroll',
    name: 'Payroll & Payslips',
    description: 'Monthly payslip availability and salary alerts',
    importance: 3,
    visibility: 0,
    vibration: true,
  },
];

export function getStoredFcmToken(): string | null {
  try {
    return localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Registers Android notification channels, FCM push listeners, and tap-to-navigate deep links.
 * Safely no-ops on web or if Firebase google-services.json is not yet configured.
 */
export async function initNativePushNotifications(
  onNavigate: (route: string) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  const handles: Array<{ remove: () => Promise<void> }> = [];

  try {
    if (Capacitor.getPlatform() === 'android') {
      await Promise.all(
        ANDROID_CHANNELS.map((channel) =>
          PushNotifications.createChannel(channel).catch(() => {})
        )
      );
    }

    handles.push(
      await PushNotifications.addListener('registration', (token) => {
        try {
          localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token.value);
          window.dispatchEvent(new CustomEvent('fastesthr:fcm-token', { detail: token.value }));
        } catch {
          // Ignore storage errors
        }
      })
    );

    handles.push(
      await PushNotifications.addListener('registrationError', (err) => {
        console.warn('Push registration skipped/failed (check google-services.json):', err.error);
      })
    );

    handles.push(
      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const route = typeof notification.data?.route === 'string' ? notification.data.route : null;
        toast(notification.title || 'FastestHR', {
          description: notification.body,
          action: route
            ? {
                label: 'View',
                onClick: () => onNavigate(route),
              }
            : undefined,
        });
      })
    );

    handles.push(
      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const route = action.notification?.data?.route;
        if (typeof route === 'string' && route.startsWith('/')) {
          onNavigate(route);
        }
      })
    );

    let permStatus = await PushNotifications.checkPermissions();
    if (permStatus.receive === 'prompt') {
      permStatus = await PushNotifications.requestPermissions();
    }

    if (permStatus.receive === 'granted') {
      await PushNotifications.register();
    }
  } catch (err) {
    console.warn('Native push initialization skipped:', err);
  }

  return () => {
    for (const handle of handles) {
      void handle.remove().catch(() => {});
    }
  };
}
