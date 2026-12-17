import { Inject, Injectable, InjectionToken, Optional } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { LocalNotificationSchema, LocalNotifications } from '@capacitor/local-notifications';
import { skip } from 'rxjs';
import { NotificationSettings } from '../models/journal-entry.model';
import { JournalService } from './journal.service';
import { SettingsService } from './settings.service';

export type LocalNotificationsAdapter = Pick<
  typeof LocalNotifications,
  'requestPermissions' | 'checkPermissions' | 'schedule' | 'getPending' | 'cancel'
>;

export const LOCAL_NOTIFICATIONS_PLUGIN = new InjectionToken<LocalNotificationsAdapter>(
  'LOCAL_NOTIFICATIONS_PLUGIN',
  {
    providedIn: 'root',
    factory: () => ({
      requestPermissions: () => LocalNotifications.requestPermissions(),
      checkPermissions: () => LocalNotifications.checkPermissions(),
      schedule: options => LocalNotifications.schedule(options),
      getPending: () => LocalNotifications.getPending(),
      cancel: options => LocalNotifications.cancel(options)
    })
  }
);

@Injectable({
  providedIn: 'root'
})
export class NotificationService {
  private readonly NOTIFICATION_ID = 1;
  private readonly SKIPPED_WEEKDAY_OCCURRENCES = 12;

  private listenersRegistered = false;
  private scheduleQueue: Promise<void> = Promise.resolve();
  private lastScheduledDateKey?: string;
  private lastHasEntryToday?: boolean;

  constructor(
    private settingsService: SettingsService,
    @Optional() private journalService?: JournalService,
    @Optional()
    @Inject(LOCAL_NOTIFICATIONS_PLUGIN)
    private localNotifications: LocalNotificationsAdapter = {
      requestPermissions: () => LocalNotifications.requestPermissions(),
      checkPermissions: () => LocalNotifications.checkPermissions(),
      schedule: options => LocalNotifications.schedule(options),
      getPending: () => LocalNotifications.getPending(),
      cancel: options => LocalNotifications.cancel(options)
    }
  ) {}

  async initialize(): Promise<void> {
    this.registerSyncListeners();

    const settings = await this.settingsService.getSettings();
    if (!settings.notifications.enabled) {
      return;
    }

    // Request permission
    const permission = await this.localNotifications.requestPermissions();
    if (permission.display === 'granted') {
      await this.scheduleNotifications();
    }
  }

  async scheduleNotifications(now: Date = new Date()): Promise<void> {
    return this.enqueue(async () => {
      const settings = await this.settingsService.getSettings();

      // Always cancel existing notifications before scheduling new ones
      await this.cancelNotificationsInternal();

      if (!settings.notifications.enabled) {
        this.lastScheduledDateKey = undefined;
        this.lastHasEntryToday = undefined;
        return;
      }

      const hasEntryToday = await this.hasEntryForDate(now);
      const isNative = Capacitor.isNativePlatform();
      const notifications = this.buildNotifications(
        settings.notifications,
        hasEntryToday,
        isNative,
        now
      );

      if (notifications.length > 0) {
        await this.localNotifications.schedule({ notifications });
      }

      this.lastScheduledDateKey = this.formatDateKey(now);
      this.lastHasEntryToday = hasEntryToday;
    });
  }

  buildNotifications(
    notificationSettings: NotificationSettings,
    hasEntryToday: boolean,
    isNative: boolean,
    now: Date = new Date()
  ): LocalNotificationSchema[] {
    if (!notificationSettings.enabled || notificationSettings.days.length === 0) {
      return [];
    }

    const [hours, minutes] = notificationSettings.time.split(':').map(Number);
    const todayDay = now.getDay();
    const skipToday = Boolean(notificationSettings.skipIfEntryToday && hasEntryToday);
    const todayReminderTime = new Date(now);
    todayReminderTime.setHours(hours, minutes, 0, 0);
    const isTodayReminderStillAhead = todayReminderTime.getTime() > now.getTime();

    const notifications: LocalNotificationSchema[] = [];
    let nextId = this.NOTIFICATION_ID;

    for (const day of notificationSettings.days) {
      if (isNative) {
        if (skipToday && day === todayDay && isTodayReminderStillAhead) {
          // Skip today's reminder while scheduling future occurrences on this
          // weekday so reminders still fire even if the app isn't reopened for weeks.
          const firstFutureDate = this.getNextNotificationDate(day, hours, minutes, now, true);
          for (let week = 0; week < this.SKIPPED_WEEKDAY_OCCURRENCES; week++) {
            const occurrenceDate = new Date(firstFutureDate);
            occurrenceDate.setDate(firstFutureDate.getDate() + week * 7);
            notifications.push({
              id: nextId++,
              title: 'Daily Gratitude Reminder',
              body: "Take a moment to reflect on what you're grateful for today.",
              schedule: {
                at: occurrenceDate,
                allowWhileIdle: true,
              },
            });
          }
        } else {
          // Capacitor's weekday is 1-7 (Sun-Sat), while our setting is 0-6
          const weekday = day + 1;
          notifications.push({
            id: nextId++,
            title: 'Daily Gratitude Reminder',
            body: "Take a moment to reflect on what you're grateful for today.",
            schedule: {
              on: {
                weekday,
                hour: hours,
                minute: minutes,
              },
              repeats: true,
              allowWhileIdle: true,
            },
          });
        }
      } else {
        notifications.push({
          id: nextId++,
          title: 'Daily Gratitude Reminder',
          body: "Take a moment to reflect on what you're grateful for today.",
          schedule: {
            at: this.getNextNotificationDate(day, hours, minutes, now, skipToday),
          },
        });
      }
    }

    return notifications;
  }

  getNextNotificationDate(
    day: number,
    hours: number,
    minutes: number,
    now: Date = new Date(),
    skipToday = false
  ): Date {
    const next = new Date(now);
    next.setHours(hours, minutes, 0, 0);

    let daysUntil = (day - now.getDay() + 7) % 7;
    if (daysUntil === 0 && (skipToday || next.getTime() <= now.getTime())) {
      daysUntil = 7;
    }

    next.setDate(next.getDate() + daysUntil);
    return next;
  }

  async cancelNotifications(): Promise<void> {
    return this.enqueue(async () => {
      await this.cancelNotificationsInternal();
      this.lastScheduledDateKey = undefined;
      this.lastHasEntryToday = undefined;
    });
  }

  async checkPermissions(): Promise<boolean> {
    const permission = await this.localNotifications.checkPermissions();
    return permission.display === 'granted';
  }

  async requestPermissions(): Promise<boolean> {
    const permission = await this.localNotifications.requestPermissions();
    return permission.display === 'granted';
  }

  async syncForToday(now: Date = new Date(), onlyWhenSkipping = false): Promise<void> {
    const settings = await this.settingsService.getSettings();
    if (!settings.notifications.enabled) {
      return;
    }
    if (onlyWhenSkipping && !settings.notifications.skipIfEntryToday) {
      return;
    }

    const currentDateKey = this.formatDateKey(now);
    const hasEntryToday = await this.hasEntryForDate(now);
    const stateChanged =
      this.lastScheduledDateKey !== currentDateKey ||
      this.lastHasEntryToday !== hasEntryToday;

    if (!stateChanged) {
      return;
    }

    const hasPermission = await this.checkPermissions();
    if (!hasPermission) {
      return;
    }

    await this.scheduleNotifications(now);
  }

  private registerSyncListeners(): void {
    if (this.listenersRegistered) {
      return;
    }
    this.listenersRegistered = true;

    if (this.journalService?.entries$) {
      this.journalService.entries$.pipe(skip(1)).subscribe(() => {
        void this.syncForToday(new Date(), true).catch(error => {
          console.error('Error syncing notifications after journal update:', error);
        });
      });
    }

    if (Capacitor.isNativePlatform()) {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void this.syncForToday(new Date(), false).catch(error => {
            console.error('Error syncing notifications on app resume:', error);
          });
        }
      });
    } else if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void this.syncForToday(new Date(), false).catch(error => {
            console.error('Error syncing notifications on visibility change:', error);
          });
        }
      });
    }
  }

  private async hasEntryForDate(date: Date): Promise<boolean> {
    if (!this.journalService) {
      return false;
    }
    const entry = await this.journalService.getEntryByDate(date);
    return Boolean(entry);
  }

  private async cancelNotificationsInternal(): Promise<void> {
    try {
      // Get all pending notifications
      const pending = await this.localNotifications.getPending();
      if (pending.notifications.length > 0) {
        const ids = pending.notifications.map(n => ({ id: n.id }));
        await this.localNotifications.cancel({ notifications: ids });
      }
    } catch (error) {
      console.error('Error canceling notifications:', error);
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.scheduleQueue.then(task, task);
    this.scheduleQueue = next.catch(() => {});
    return next;
  }

  private formatDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
