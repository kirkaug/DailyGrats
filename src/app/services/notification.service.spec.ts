import { BehaviorSubject } from 'rxjs';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications, LocalNotificationSchema } from '@capacitor/local-notifications';
import { NotificationService } from './notification.service';
import { DEFAULT_SETTINGS, SettingsService } from './settings.service';
import { JournalService } from './journal.service';
import { AppSettings, JournalEntry } from '../models/journal-entry.model';

describe('NotificationService', () => {
  it('computes future notification dates on web so notifications do not fire immediately on page load', async () => {
    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => DEFAULT_SETTINGS
    };
    const notificationService = new NotificationService(mockSettingsService as SettingsService);

    // Thursday Oct 22, 2026 at 15:41 local time (getDay() === 4)
    const now = new Date(2026, 9, 22, 15, 41, 0, 0);

    for (let day = 0; day <= 6; day++) {
      // Case A: time earlier in the day (08:00) -> today's notification should be scheduled 7 days ahead
      const nextMorning = notificationService.getNextNotificationDate(day, 8, 0, now);
      expect(nextMorning.getTime()).toBeGreaterThan(now.getTime());
      expect(nextMorning.getDay()).toBe(day);
      expect(nextMorning.getHours()).toBe(8);
      expect(nextMorning.getMinutes()).toBe(0);

      // Case B: time later in the day (20:00) -> today's notification should be scheduled later today
      const nextEvening = notificationService.getNextNotificationDate(day, 20, 0, now);
      expect(nextEvening.getTime()).toBeGreaterThan(now.getTime());
      expect(nextEvening.getDay()).toBe(day);
      expect(nextEvening.getHours()).toBe(20);
      expect(nextEvening.getMinutes()).toBe(0);
    }
  });

  it('skips today on web when skipIfEntryToday is enabled and an entry exists today', () => {
    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => DEFAULT_SETTINGS
    };
    const notificationService = new NotificationService(mockSettingsService as SettingsService);

    // Thursday Oct 22, 2026 at 15:41 local time (getDay() === 4)
    const now = new Date(2026, 9, 22, 15, 41, 0, 0);
    const settings = {
      enabled: true,
      time: '20:00',
      days: [4, 5], // Thu, Fri
      skipIfEntryToday: true
    };

    // With entry today: Thursday should be pushed to next week (Oct 29), Friday stays tomorrow (Oct 23)
    const skipped = notificationService.buildNotifications(settings, true, false, now);
    expect(skipped.length).toBe(2);
    expect(skipped[0].schedule?.at?.getFullYear()).toBe(2026);
    expect(skipped[0].schedule?.at?.getMonth()).toBe(9);
    expect(skipped[0].schedule?.at?.getDate()).toBe(29);
    expect(skipped[1].schedule?.at?.getDate()).toBe(23);

    // Without entry today: Thursday stays today (Oct 22)
    const notSkipped = notificationService.buildNotifications(settings, false, false, now);
    expect(notSkipped[0].schedule?.at?.getDate()).toBe(22);

    // With skipIfEntryToday disabled: Thursday stays today even when an entry exists
    const disabledSkip = notificationService.buildNotifications(
      { ...settings, skipIfEntryToday: false },
      true,
      false,
      now
    );
    expect(disabledSkip[0].schedule?.at?.getDate()).toBe(22);
  });

  it('skips today on native by scheduling future weekly occurrences while keeping other weekdays repeating', () => {
    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => DEFAULT_SETTINGS
    };
    const notificationService = new NotificationService(mockSettingsService as SettingsService);

    // Thursday Oct 22, 2026 at 15:41 local time (getDay() === 4, Capacitor weekday === 5)
    const now = new Date(2026, 9, 22, 15, 41, 0, 0);
    const settings = {
      enabled: true,
      time: '20:00',
      days: [4, 5], // Thu (today), Fri
      skipIfEntryToday: true
    };

    const skippedNative = notificationService.buildNotifications(settings, true, true, now);
    const repeating = skippedNative.filter(n => n.schedule?.on !== undefined);
    const oneOff = skippedNative.filter(n => n.schedule?.at !== undefined);

    // Friday stays a repeating weekly notification (Capacitor weekday 6)
    expect(repeating.length).toBe(1);
    expect(repeating[0].schedule?.on?.weekday).toBe(6);
    expect(repeating[0].schedule?.repeats).toBe(true);

    // Thursday (today) is NOT scheduled for today; instead future Thursdays start Oct 29
    expect(oneOff.length).toBe(12);
    expect(oneOff[0].schedule?.at?.getDate()).toBe(29);
    expect(oneOff[0].schedule?.at?.getHours()).toBe(20);
    expect(oneOff[0].schedule?.at?.getMinutes()).toBe(0);
    expect(oneOff[1].schedule?.at?.getDate()).toBe(5); // Nov 5
    expect(oneOff.every(n => n.schedule?.at && n.schedule.at.getDay() === 4)).toBe(true);

    // All notification IDs must be unique
    const ids = new Set(skippedNative.map(n => n.id));
    expect(ids.size).toBe(skippedNative.length);

    // If today's reminder time has already passed (08:00 < 15:41), repeating on-weekday already skips today
    const pastTimeNative = notificationService.buildNotifications(
      { ...settings, time: '08:00' },
      true,
      true,
      now
    );
    expect(pastTimeNative.length).toBe(2);
    expect(pastTimeNative.every(n => n.schedule?.repeats === true)).toBe(true);
  });

  it('automatically reschedules notifications when an entry for today is created or deleted', async () => {
    const today = new Date();
    const entriesSubject = new BehaviorSubject<JournalEntry[]>([]);

    const mockJournalService: Partial<JournalService> = {
      entries$: entriesSubject.asObservable(),
      getEntryByDate: async (date: Date) =>
        entriesSubject.value.find(
          e =>
            e.date.getFullYear() === date.getFullYear() &&
            e.date.getMonth() === date.getMonth() &&
            e.date.getDate() === date.getDate()
        )
    };

    const enabledSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      notifications: {
        enabled: true,
        time: '23:59',
        days: [today.getDay()],
        skipIfEntryToday: true
      }
    };

    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => structuredClone(enabledSettings)
    };

    const scheduledBatches: LocalNotificationSchema[][] = [];
    const origIsNative = Capacitor.isNativePlatform;
    const mockLocalNotifications: Partial<typeof LocalNotifications> = {
      requestPermissions: async () => ({ display: 'granted' }),
      checkPermissions: async () => ({ display: 'granted' }),
      getPending: async () => ({ notifications: [] }),
      cancel: async () => {},
      schedule: async ({ notifications }) => {
        scheduledBatches.push(notifications);
        return { notifications: notifications.map(n => ({ id: n.id })) };
      }
    };

    try {
      Capacitor.isNativePlatform = () => false;

      const service = new NotificationService(
        mockSettingsService as SettingsService,
        mockJournalService as JournalService,
        mockLocalNotifications as typeof LocalNotifications
      );

      await service.initialize();
      expect(scheduledBatches.length).toBe(1);
      // Before entry exists: scheduled for today (assuming before 23:59)
      const initialScheduledDate = scheduledBatches[0][0].schedule?.at;
      expect(initialScheduledDate).toBeDefined();

      // Creating an entry today triggers a reschedule that skips today
      const todayEntry: JournalEntry = {
        id: 'today-1',
        date: new Date(),
        content: 'Grateful today',
        createdAt: new Date(),
        updatedAt: new Date()
      };
      entriesSubject.next([todayEntry]);
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(scheduledBatches.length).toBe(2);
      const afterEntryDate = scheduledBatches[1][0].schedule?.at!;
      expect(afterEntryDate.getDate()).not.toBe(today.getDate());

      // Adding a second entry today does NOT redundantly reschedule
      entriesSubject.next([
        todayEntry,
        {
          id: 'today-2',
          date: new Date(),
          content: 'Second entry today',
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ]);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(scheduledBatches.length).toBe(2);

      // Deleting all entries for today restores today's schedule
      entriesSubject.next([]);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(scheduledBatches.length).toBe(3);
    } finally {
      Capacitor.isNativePlatform = origIsNative;
    }
  });
});
