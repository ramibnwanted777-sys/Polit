export interface NotificationPrefs {
  sound: boolean;
  browserPush: boolean;
}

export const NOTIF_PREFS_KEY = 'orderpilot_notification_prefs';
export const NOTIF_PREFS_EVENT = 'orderpilot:notification-prefs';

export function loadNotificationPrefs(): NotificationPrefs {
  const defaults: NotificationPrefs = { sound: true, browserPush: false };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(NOTIF_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      sound: parsed.sound !== false,
      browserPush: parsed.browserPush === true,
    };
  } catch {
    return defaults;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(NOTIF_PREFS_EVENT, { detail: prefs }));
  } catch {
    // Preferences are optional; notifications still work without storage.
  }
}
