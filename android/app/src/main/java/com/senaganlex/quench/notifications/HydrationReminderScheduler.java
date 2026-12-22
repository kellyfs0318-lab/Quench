package com.senaganlex.quench.notifications;

import android.content.Context;

import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import java.util.concurrent.TimeUnit;

/** Keeps hydration reminders scheduled independently of the WebView lifecycle. */
public final class HydrationReminderScheduler {
    public static final String UNIQUE_WORK_NAME = "quench-hydration-reminders";
    public static final String PREFERENCES_NAME = "quench_reminder_prefs";
    public static final String KEY_ENABLED = "enabled";
    public static final String KEY_INTERVAL_MINUTES = "intervalMinutes";
    public static final String KEY_START_MINUTES = "startMinutes";
    public static final String KEY_END_MINUTES = "endMinutes";
    public static final String KEY_LAST_NOTIFICATION_AT = "lastNotificationAt";
    public static final String KEY_SCHEDULE_VERSION = "scheduleVersion";

    private HydrationReminderScheduler() { }

    public static void configure(Context context, boolean enabled, int intervalMinutes,
                                 int startMinutes, int endMinutes, long lastReminderAt) {
        android.content.SharedPreferences preferences = context.getSharedPreferences(
            PREFERENCES_NAME, Context.MODE_PRIVATE
        );
        long scheduleVersion = preferences.getLong(KEY_SCHEDULE_VERSION, 0L) + 1L;
        preferences.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putInt(KEY_INTERVAL_MINUTES, intervalMinutes)
            .putInt(KEY_START_MINUTES, startMinutes)
            .putInt(KEY_END_MINUTES, endMinutes)
            .putLong(KEY_SCHEDULE_VERSION, scheduleVersion)
            .apply();
        if (lastReminderAt > 0L) {
            preferences.edit().putLong(KEY_LAST_NOTIFICATION_AT, lastReminderAt).apply();
        }

        WorkManager workManager = WorkManager.getInstance(context);
        workManager.cancelUniqueWork(UNIQUE_WORK_NAME);
        if (!enabled) return;

        OneTimeWorkRequest request = buildNextRequest(intervalMinutes);
        workManager.enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.REPLACE, request);
    }

    static void scheduleNext(Context context, long expectedVersion, int intervalMinutes) {
        android.content.SharedPreferences preferences = context.getSharedPreferences(
            PREFERENCES_NAME, Context.MODE_PRIVATE
        );
        if (!isCurrentSchedule(
            preferences.getBoolean(KEY_ENABLED, false),
            preferences.getLong(KEY_SCHEDULE_VERSION, 0L),
            expectedVersion
        )) {
            return;
        }

        WorkManager.getInstance(context).enqueueUniqueWork(
            UNIQUE_WORK_NAME,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            buildNextRequest(intervalMinutes)
        );
    }

    static boolean isCurrentSchedule(boolean enabled, long currentVersion, long expectedVersion) {
        return enabled && currentVersion == expectedVersion;
    }

    private static OneTimeWorkRequest buildNextRequest(int intervalMinutes) {
        return new OneTimeWorkRequest.Builder(HydrationReminderWorker.class)
            .setInitialDelay(intervalMinutes, TimeUnit.MINUTES)
            .build();
    }
}
