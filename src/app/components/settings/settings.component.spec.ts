import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, WriteFileOptions } from '@capacitor/filesystem';
import { ShareOptions } from '@capacitor/share';
import { FILESYSTEM_PLUGIN, SettingsComponent, SHARE_PLUGIN } from './settings.component';
import { JournalService } from '../../services/journal.service';
import { DEFAULT_SETTINGS, SettingsService } from '../../services/settings.service';
import { NotificationService } from '../../services/notification.service';
import { AppSettings, JournalEntry } from '../../models/journal-entry.model';

describe('SettingsComponent', () => {
  it('writes backup file to Cache and opens native share sheet when exporting on a native platform', async () => {
    const mockEntries: JournalEntry[] = [
      {
        id: 'native1',
        date: new Date('2026-10-22T10:00:00Z'),
        content: 'Native export test',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        updatedAt: new Date('2026-10-22T10:00:00Z')
      }
    ];

    const mockJournalService: Partial<JournalService> = {
      getEntries: async () => mockEntries,
      exportEntries: async () => JSON.stringify({ version: 1, entries: mockEntries })
    };

    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => DEFAULT_SETTINGS
    };

    const mockNotificationService: Partial<NotificationService> = {
      checkPermissions: async () => true
    };

    let writtenOptions: WriteFileOptions | undefined;
    let sharedOptions: ShareOptions | undefined;

    const mockFilesystem = {
      writeFile: async (options: WriteFileOptions) => {
        writtenOptions = options;
        return { uri: `file:///data/user/0/com.dailygrats.app/cache/${options.path}` };
      }
    };

    const mockShare = {
      share: async (options: ShareOptions) => {
        sharedOptions = options;
        return { activityType: 'com.google.android.apps.docs' };
      }
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: JournalService, useValue: mockJournalService },
        { provide: SettingsService, useValue: mockSettingsService },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: FILESYSTEM_PLUGIN, useValue: mockFilesystem },
        { provide: SHARE_PLUGIN, useValue: mockShare },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } }
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsComponent);
    const component = fixture.componentInstance;

    const origIsNative = Capacitor.isNativePlatform;

    try {
      Capacitor.isNativePlatform = () => true;

      await component.exportEntries();

      expect(writtenOptions).toBeDefined();
      expect(writtenOptions?.directory).toBe(Directory.Cache);
      expect(writtenOptions?.encoding).toBe(Encoding.UTF8);
      expect(writtenOptions?.path).toMatch(/^dailygrats-entries-\d{4}-\d{2}-\d{2}\.json$/);

      expect(sharedOptions).toBeDefined();
      expect(sharedOptions?.files?.length).toBe(1);
      expect(sharedOptions?.files?.[0]).toMatch(
        /^file:\/\/\/data\/user\/0\/com\.dailygrats\.app\/cache\/dailygrats-entries-\d{4}-\d{2}-\d{2}\.json$/
      );
      expect(component.importExportError).toBe(false);
      expect(component.importExportMessage).toBe('Exported 1 entry successfully.');
    } finally {
      Capacitor.isNativePlatform = origIsNative;
    }
  });

  it('silently clears status when user cancels the native share sheet', async () => {
    const mockJournalService: Partial<JournalService> = {
      getEntries: async () => [],
      exportEntries: async () => JSON.stringify({ version: 1, entries: [] })
    };

    const mockFilesystem = {
      writeFile: async (options: WriteFileOptions) => ({
        uri: `file:///cache/${options.path}`
      })
    };

    const mockShare = {
      share: async () => {
        throw new Error('Share canceled');
      }
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: JournalService, useValue: mockJournalService },
        { provide: SettingsService, useValue: { getSettings: async () => DEFAULT_SETTINGS } },
        { provide: NotificationService, useValue: { checkPermissions: async () => true } },
        { provide: FILESYSTEM_PLUGIN, useValue: mockFilesystem },
        { provide: SHARE_PLUGIN, useValue: mockShare },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } }
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsComponent);
    const component = fixture.componentInstance;

    const origIsNative = Capacitor.isNativePlatform;
    try {
      Capacitor.isNativePlatform = () => true;
      await component.exportEntries();

      expect(component.importExportError).toBe(false);
      expect(component.importExportMessage).toBe('');
      expect(component.isProcessingData).toBe(false);
    } finally {
      Capacitor.isNativePlatform = origIsNative;
    }
  });

  it('debounces AI config input and does not reschedule notifications on non-notification updates', async () => {
    let updateSettingsCount = 0;
    let scheduleCount = 0;
    let cancelCount = 0;

    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => structuredClone(DEFAULT_SETTINGS),
      updateSettings: async (updates: Partial<AppSettings>) => {
        updateSettingsCount++;
        return { ...DEFAULT_SETTINGS, ...updates };
      }
    };

    const mockNotificationService: Partial<NotificationService> = {
      checkPermissions: async () => true,
      scheduleNotifications: async () => {
        scheduleCount++;
      },
      cancelNotifications: async () => {
        cancelCount++;
      }
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: JournalService, useValue: {} },
        { provide: SettingsService, useValue: mockSettingsService },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } }
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsComponent);
    const component = fixture.componentInstance;
    await component.ngOnInit();

    // Blurring without typing should not trigger a storage write
    await component.flushPendingAiConfig();
    expect(updateSettingsCount).toBe(0);

    component.settings.aiApiKey = 'k';
    component.onAiConfigInput();
    component.settings.aiApiKey = 'ke';
    component.onAiConfigInput();
    component.settings.aiApiKey = 'key-123';
    component.onAiConfigInput();

    expect(updateSettingsCount).toBe(0);

    await component.flushPendingAiConfig();
    expect(updateSettingsCount).toBe(1);
    expect(scheduleCount).toBe(0);
    expect(cancelCount).toBe(0);

    // Subsequent blur after flush should be a no-op
    await component.flushPendingAiConfig();
    expect(updateSettingsCount).toBe(1);

    await component.updateTheme('dark');
    expect(updateSettingsCount).toBe(2);
    expect(scheduleCount).toBe(0);
    expect(cancelCount).toBe(0);
  });

  it('saves and reschedules notifications when skipIfEntryToday is toggled', async () => {
    let savedSettings: AppSettings | undefined;
    let scheduleCount = 0;

    const enabledSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      notifications: {
        ...DEFAULT_SETTINGS.notifications,
        enabled: true,
        skipIfEntryToday: true
      }
    };

    const mockSettingsService: Partial<SettingsService> = {
      getSettings: async () => structuredClone(enabledSettings),
      updateSettings: async (updates: Partial<AppSettings>) => {
        savedSettings = {
          ...enabledSettings,
          ...updates,
          notifications: {
            ...enabledSettings.notifications,
            ...(updates.notifications || {})
          }
        };
        return savedSettings;
      }
    };

    const mockNotificationService: Partial<NotificationService> = {
      checkPermissions: async () => true,
      scheduleNotifications: async () => {
        scheduleCount++;
      },
      cancelNotifications: async () => {}
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: JournalService, useValue: {} },
        { provide: SettingsService, useValue: mockSettingsService },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } }
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsComponent);
    const component = fixture.componentInstance;
    await component.ngOnInit();

    expect(component.settings.notifications.skipIfEntryToday).toBe(true);

    component.settings.notifications.skipIfEntryToday = false;
    await component.toggleSkipIfEntryToday();

    expect(savedSettings?.notifications.skipIfEntryToday).toBe(false);
    expect(scheduleCount).toBe(1);
  });
});
