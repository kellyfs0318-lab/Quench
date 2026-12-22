package com.senaganlex.quench.notifications;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(
    name = "HydrationReminder",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class HydrationReminderPlugin extends Plugin {

    @PluginMethod
    public void checkNotificationPermission(PluginCall call) {
        resolveNotificationPermission(call);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED) {
            resolveNotificationPermission(call);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        resolveNotificationPermission(call);
    }

    private void resolveNotificationPermission(PluginCall call) {
        boolean runtimeGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        JSObject result = new JSObject();
        result.put("granted", runtimeGranted);
        result.put("enabled", runtimeGranted && HydrationReminderWorker.areChannelNotificationsEnabled(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        int interval = call.getInt("interval", 60);
        String start = call.getString("start", "09:00");
        String end = call.getString("end", "21:00");
        long lastReminderAt = call.getLong("lastReminderAt", 0L);

        if (interval < 15 || interval > 240 || !isValidTime(start) || !isValidTime(end)) {
            call.reject("Invalid hydration reminder settings.");
            return;
        }

        if (enabled) HydrationReminderWorker.ensureNotificationChannel(getContext());
        HydrationReminderScheduler.configure(
            getContext(), enabled, interval, toMinutes(start), toMinutes(end), lastReminderAt
        );

        JSObject result = new JSObject();
        result.put("enabled", enabled);
        result.put("interval", interval);
        call.resolve(result);
    }

    private static boolean isValidTime(String value) {
        return value != null && value.matches("(?:[01]\\d|2[0-3]):[0-5]\\d");
    }

    private static int toMinutes(String value) {
        String[] parts = value.split(":");
        return Integer.parseInt(parts[0]) * 60 + Integer.parseInt(parts[1]);
    }
}
