package com.shiftassist.vardiya;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "ShiftNative")
public class ShiftNativePlugin extends Plugin {

    private static final int DARK_BAR_COLOR = Color.parseColor("#0F172A");
    private static final int LIGHT_BAR_COLOR = Color.parseColor("#F8FAFC");

    @PluginMethod
    public void setShiftAlarm(PluginCall call) {
        Integer rawHour = call.getInt("hour");
        if (rawHour == null) {
            call.reject("hour is required");
            return;
        }
        int hour = Math.max(0, Math.min(23, rawHour));
        Integer rawMinute = call.getInt("minute", 0);
        int minute = Math.max(0, Math.min(59, rawMinute != null ? rawMinute : 0));
        String message = call.getString("message", "Vardiya Alarmı");
        boolean skipUi = Boolean.TRUE.equals(call.getBoolean("skipUi", false));

        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, minute)
            .putExtra(AlarmClock.EXTRA_MESSAGE, message)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("scheduled", true);
            call.resolve(ret);
        } catch (ActivityNotFoundException e) {
            call.reject("No alarm clock app available", e);
        } catch (Exception e) {
            call.reject("Failed to set alarm", e);
        }
    }

    @PluginMethod
    public void syncWidgetSnapshot(PluginCall call) {
        String jsonSchedule = call.getString("jsonSchedule");
        if (jsonSchedule == null || jsonSchedule.trim().isEmpty()) {
            call.reject("jsonSchedule is required");
            return;
        }
        try {
            Context context = getContext();
            SharedPreferences prefs = context.getSharedPreferences(
                ShiftWidgetProvider.PREFS_NAME,
                Context.MODE_PRIVATE
            );
            prefs.edit().putString(ShiftWidgetProvider.KEY_SNAPSHOT, jsonSchedule).apply();
            ShiftWidgetProvider.updateAllWidgets(context);

            JSObject ret = new JSObject();
            ret.put("synced", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to sync widget snapshot", e);
        }
    }

    @PluginMethod
    public void openCalendarInsert(PluginCall call) {
        String title = call.getString("title", "");
        String description = call.getString("description", "");
        Long beginTime = getEpochMillis(call, "beginMs");
        if (beginTime == null) {
            beginTime = getEpochMillis(call, "beginTime");
        }
        Long endTime = getEpochMillis(call, "endMs");
        if (endTime == null) {
            endTime = getEpochMillis(call, "endTime");
        }
        boolean allDay = Boolean.TRUE.equals(call.getBoolean("allDay", false));

        Intent intent = new Intent(Intent.ACTION_INSERT)
            .setData(CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, title)
            .putExtra(CalendarContract.Events.DESCRIPTION, description)
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        if (beginTime != null) {
            intent.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, beginTime);
        }
        if (endTime != null) {
            intent.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endTime);
        }

        try {
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (ActivityNotFoundException e) {
            call.reject("No calendar app available", e);
        } catch (Exception e) {
            call.reject("Failed to open calendar insert", e);
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        String rawFilename = call.getString("filename", "vardiya-export.txt");
        String mimeType = call.getString("mimeType", "text/plain");
        String title = call.getString("title", "Paylaş");
        String base64 = call.getString("base64");
        String content = call.getString("data");
        if (content == null) {
            content = call.getString("content");
        }
        boolean contentIsBase64 = Boolean.TRUE.equals(call.getBoolean("isBase64", false));

        String safeName = new File(rawFilename == null ? "vardiya-export.txt" : rawFilename)
            .getName()
            .replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) {
            safeName = "vardiya-export";
        }

        byte[] data;
        try {
            if (base64 != null && !base64.isEmpty()) {
                data = Base64.decode(base64, Base64.DEFAULT);
            } else if (content != null) {
                data = contentIsBase64
                    ? Base64.decode(content, Base64.DEFAULT)
                    : content.getBytes(StandardCharsets.UTF_8);
            } else {
                call.reject("content or base64 is required");
                return;
            }
        } catch (IllegalArgumentException e) {
            call.reject("Invalid base64 payload", e);
            return;
        }

        Context context = getContext();
        File shareDir = new File(context.getCacheDir(), "shared");
        if (!shareDir.exists() && !shareDir.mkdirs()) {
            call.reject("Failed to create share cache directory");
            return;
        }

        File outFile = new File(shareDir, safeName);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(data);
        } catch (IOException e) {
            call.reject("Failed to write share file", e);
            return;
        }

        try {
            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                outFile
            );
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType(Intent.normalizeMimeType(mimeType));
            sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
            sendIntent.setClipData(ClipData.newRawUri(safeName, uri));
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(sendIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            context.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("shared", true);
            call.resolve(ret);
        } catch (ActivityNotFoundException e) {
            call.reject("No app available to share file", e);
        } catch (Exception e) {
            call.reject("Failed to share file", e);
        }
    }

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        boolean isDark = Boolean.TRUE.equals(call.getBoolean("isDark", true));
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                call.reject("Activity destroyed");
                return;
            }
            Window window = activity.getWindow();
            if (window == null) {
                call.reject("Window unavailable");
                return;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                int barColor = isDark ? DARK_BAR_COLOR : LIGHT_BAR_COLOR;
                applyBarColors(window, barColor);
            }

            View decorView = window.getDecorView();
            WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, decorView);
            // Light appearance flag means dark icons for light backgrounds.
            boolean useDarkIcons = !isDark;
            controller.setAppearanceLightStatusBars(useDarkIcons);
            controller.setAppearanceLightNavigationBars(useDarkIcons);

            JSObject ret = new JSObject();
            ret.put("updated", true);
            call.resolve(ret);
        });
    }

    @SuppressWarnings("deprecation")
    private static void applyBarColors(Window window, int color) {
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
    }

    private static Long getEpochMillis(PluginCall call, String key) {
        Long value = call.getLong(key);
        if (value != null) {
            return value;
        }
        Double dbl = call.getDouble(key);
        return dbl != null ? dbl.longValue() : null;
    }
}
