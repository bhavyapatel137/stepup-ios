// Local reminders (no server push needed). Phone app only.
//  - the daily walk reminder (Profile), id DAILY_ID
//  - run room reminders: the evening before and 30 minutes before each run, ids starting with "room:"
// Each kind is cancelled by its own ids, so turning one off never removes the other.
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { ReminderItem } from './runRooms';

export const remindersSupported = true;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

const MESSAGES = [
  'Time for a walk 👟 How close are you to today’s goal?',
  'A 15-minute walk is about 1,500 steps. Go get them!',
  'Your streak is waiting. Open Streakr and check your steps.',
];

const DAILY_ID = 'daily-walk';

async function allowed(ask: boolean): Promise<boolean> {
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && ask && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  return perm.granted;
}

/** Schedules one reminder a day at `hour`:00. Returns false if notifications are not allowed. */
export async function scheduleDailyReminder(hour: number, stepGoal: number): Promise<boolean> {
  if (!(await allowed(true))) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Daily reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await cancelReminders();
  await Notifications.scheduleNotificationAsync({
    identifier: DAILY_ID,
    content: {
      title: 'Streakr',
      body: `${MESSAGES[hour % MESSAGES.length]} Goal: ${stepGoal.toLocaleString('en-IN')} steps.`,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute: 0, channelId: 'reminders' },
  });
  return true;
}

/** Turns the daily walk reminder off (run room reminders stay). */
export async function cancelReminders(): Promise<void> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  // Older versions scheduled the daily reminder without an id; it is the only repeating one.
  const daily = all.filter((n) => n.identifier === DAILY_ID || !n.identifier.startsWith('room:'));
  await Promise.all(daily.map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}

/**
 * Replaces all run room reminders with `plan` (see reminderPlan in runRooms.ts). `ask` = may show the
 * permission prompt. Returns false when notifications aren't allowed.
 */
export async function syncRunReminders(plan: ReminderItem[], ask: boolean): Promise<boolean> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(all.filter((n) => n.identifier.startsWith('room:')).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
  if (!plan.length) return true;
  if (!(await allowed(ask))) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('runs', {
      name: 'Run room reminders',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  for (const r of plan) {
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, body: r.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: 'runs' },
    });
  }
  return true;
}
