// Web version: browsers on iPhone can't schedule reminders for a web app like this one,
// so reminders are only offered in the Android/iPhone app (see reminders.native.ts).
export const remindersSupported = false;

export async function scheduleDailyReminder(_hour: number, _stepGoal: number): Promise<boolean> {
  return false;
}

export async function cancelReminders(): Promise<void> {}

export async function syncRunReminders(_plan: import('./runRooms').ReminderItem[], _ask: boolean): Promise<boolean> {
  return false;
}

export async function prepareKmAlerts(): Promise<boolean> {
  return false;
}

export async function kmAlert(_title: string, _body: string): Promise<void> {}
