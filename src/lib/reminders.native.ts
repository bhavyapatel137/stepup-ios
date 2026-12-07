// Daily walk reminders (local notifications, no server needed). Phone app only.
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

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

/** Schedules one reminder a day at `hour`:00. Returns false if notifications are not allowed. */
export async function scheduleDailyReminder(hour: number, stepGoal: number): Promise<boolean> {
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return false;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Daily reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await Notifications.cancelAllScheduledNotificationsAsync();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Streakr',
      body: `${MESSAGES[hour % MESSAGES.length]} Goal: ${stepGoal.toLocaleString('en-IN')} steps.`,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute: 0, channelId: 'reminders' },
  });
  return true;
}

export async function cancelReminders(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
}
