package com.senaganlex.quench.notifications;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.senaganlex.quench.R;

import java.util.Calendar;

/** Runs from WorkManager even when Quench's activity and WebView are stopped. */
public class HydrationReminderWorker extends Worker {
    private static final String CHANNEL_ID = "quench-hydration-reminders";
    private static final int NOTIFICATION_ID = 73001;
    private static final long MINIMUM_INTERVAL_MILLIS = 60_000L;

    public HydrationReminderWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @NonNull
    @Override
    @SuppressLint("MissingPermission") // areChannelNotificationsEnabled checks runtime and channel permission first.
    public Result doWork() {
        Context context = getApplicationContext();
        SharedPreferences preferences = context.getSharedPreferences(
            HydrationReminderScheduler.PREFERENCES_NAME, Context.MODE_PRIVATE
        );

        if (!preferences.getBoolean(HydrationReminderScheduler.KEY_ENABLED, false)) {
            return Result.success();
        }

        long scheduleVersion = preferences.getLong(HydrationReminderScheduler.KEY_SCHEDULE_VERSION, 0L);
        int intervalMinutes = preferences.getInt(HydrationReminderScheduler.KEY_INTERVAL_MINUTES, 60);
        int startMinutes = preferences.getInt(HydrationReminderScheduler.KEY_START_MINUTES, 540);
        int endMinutes = preferences.getInt(HydrationReminderScheduler.KEY_END_MINUTES, 1260);
        Calendar now = Calendar.getInstance();
        int currentMinutes = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);

        if (!isWithinActiveHours(currentMinutes, startMinutes, endMinutes)) {
            HydrationReminderScheduler.scheduleNext(context, scheduleVersion, intervalMinutes);
            return Result.success();
        }

        long nowMillis = System.currentTimeMillis();
        long lastNotificationAt = preferences.getLong(
            HydrationReminderScheduler.KEY_LAST_NOTIFICATION_AT, 0L
        );
        long intervalMillis = intervalMinutes * MINIMUM_INTERVAL_MILLIS;
        if (lastNotificationAt > 0L && nowMillis - lastNotificationAt < intervalMillis) {
            HydrationReminderScheduler.scheduleNext(context, scheduleVersion, intervalMinutes);
            return Result.success();
        }

        try {
            ensureNotificationChannel(context);
            if (isApplicationVisible(context) || !areChannelNotificationsEnabled(context)) {
                HydrationReminderScheduler.scheduleNext(context, scheduleVersion, intervalMinutes);
                return Result.success();
            }

            Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
            PendingIntent contentIntent = launchIntent == null ? null : PendingIntent.getActivity(
                context,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_quench)
                .setContentTitle("A gentle hydration pause")
                .setContentText("Take a sip of water. Every glass is a little act of care.")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(
                    "Take a sip of water. Every glass is a little act of care."
                ))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setContentIntent(contentIntent)
                .build();

            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification);
            preferences.edit().putLong(
                HydrationReminderScheduler.KEY_LAST_NOTIFICATION_AT, nowMillis
            ).apply();
        } catch (RuntimeException exception) {
            Log.e("QuenchReminder", "Could not deliver the hydration reminder notification.", exception);
        }

        HydrationReminderScheduler.scheduleNext(context, scheduleVersion, intervalMinutes);
        return Result.success();
    }

    static boolean isWithinActiveHours(int currentMinutes, int startMinutes, int endMinutes) {
        if (startMinutes <= endMinutes) {
            return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
        }
        return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
    }

    private static boolean isApplicationVisible(Context context) {
        ActivityManager.RunningAppProcessInfo processInfo = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(processInfo);
        return processInfo.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE;
    }

    static void ensureNotificationChannel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Hydration reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Gentle reminders to take a drink of water.");
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }

    static boolean areChannelNotificationsEnabled(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

}
